// ============================================================
//  commands/standings.js
// ============================================================

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { CONFERENCE_CHOICES } = require('../config/conferences');
const {
  getLatestLeagueData,
  getConferenceStandings,
  getConferenceLogoUrl,
  getConferenceColor,
  getConferenceAbbrev,
  formatRecord,
} = require('../utils/data');
const { getUserTeam } = require('../utils/userMap');
const { buildRace, canQualify, hasClinched } = require('../utils/conferenceRace');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('standings')
    .setDescription('Show conference standings and the race for the two championship spots')
    .addStringOption((opt) =>
      opt
        .setName('conference')
        .setDescription('Conference abbreviation (defaults to your linked team conference)')
        .setRequired(false)
        .addChoices(...CONFERENCE_CHOICES)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const leagueData = getLatestLeagueData();
    if (!leagueData) {
      return interaction.editReply('❌ No league data loaded. Ask a commissioner to run `/loadweek`.');
    }

    let conference = interaction.options.getString('conference');
    let userTeam = null;

    if (conference) {
      try {
        userTeam = await getUserTeam(leagueData, interaction.user.id);
      } catch {
        userTeam = null;
      }
    }

    if (!conference) {
      userTeam = await getUserTeam(leagueData, interaction.user.id);
      if (!userTeam) {
        return interaction.editReply(
          '❌ No conference specified and no linked coach found. Pass a conference or run `/iam coach:<your name>` first.'
        );
      }

      conference = getConferenceAbbrev(leagueData, userTeam.cid);
      if (!conference) {
        return interaction.editReply(`❌ Could not determine the conference for **${userTeam.abbrev}**.`);
      }
    }

    const confStandings = getConferenceStandings(leagueData, conference);

    if (!confStandings) {
      return interaction.editReply(`❌ Could not find conference **${conference}** in the loaded file.`);
    }

    const conferenceLogo = getConferenceLogoUrl(leagueData, confStandings.conferenceAbbrev);
    const conferenceColor = getConferenceColor(leagueData, confStandings.conferenceAbbrev);
    const highlightedTid = userTeam?.cid === confStandings.cid ? userTeam.tid : null;

    if (!confStandings.teams.length) {
      return interaction.editReply(`No active teams with season records in **${conference}**.`);
    }

    const { state, h2h, games } = buildRace(leagueData, confStandings);
    const lines = confStandings.teams.map(team => {
      const overall = formatRecord(team.wins, team.losses, team.ties);
      const confRec = formatRecord(team.confWins, team.confLosses, team.confTies);
      const marker = team.tid === highlightedTid ? '⭐ ' : '';
      let status = '';
      if (hasClinched(state, h2h, games, team.tid)) status = '  ✅ **Clinched**';
      else if (!canQualify(state, h2h, games, team.tid)) status = '  ❌ **Eliminated**';

      return (
        `${marker}\`${String(team.rank).padStart(2)}.\` **${team.name}** (${team.abbrev})${status}\n` +
        `Overall: **${overall}**  •  Conf: **${confRec}**`
      );
    });

    const embed = new EmbedBuilder()
      .setTitle(`${confStandings.conferenceAbbrev} — Conference Standings`)
      .setColor(conferenceColor)
      .setDescription(lines.join('\n\n'))
      .setFooter({
        text: 'Top two advance to the championship game. Conference record → group head-to-head. Later tiebreakers remain unresolved.',
      });
    if (conferenceLogo) embed.setThumbnail(conferenceLogo);
    return interaction.editReply({ embeds: [embed] });
  },
};
