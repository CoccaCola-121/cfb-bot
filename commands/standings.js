// ============================================================
//  commands/standings.js
// ============================================================

const { buttons, beginView } = require('../utils/navigation');
const { card, rankTag } = require('../utils/cards');
const { SlashCommandBuilder } = require('discord.js');
const { CONFERENCE_CHOICES } = require('../config/conferences');
const {
  getLatestLeagueData,
  getConferenceStandings,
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

  async execute(interaction, navigation) {
    const respond = await beginView(interaction, navigation);

    const leagueData = await getLatestLeagueData();
    if (!leagueData) {
      return respond('❌ No league data loaded. Ask a commissioner to run `/loadweek`.');
    }

    let conference = navigation?.key ?? interaction.options.getString('conference');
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
        return respond(
          '❌ No conference specified and no linked coach found. Pass a conference or run `/iam coach:<your name>` first.'
        );
      }

      conference = getConferenceAbbrev(leagueData, userTeam.cid);
      if (!conference) {
        return respond(`❌ Could not determine the conference for **${userTeam.abbrev}**.`);
      }
    }

    const confStandings = getConferenceStandings(leagueData, conference);

    if (!confStandings) {
      return respond(`❌ Could not find conference **${conference}** in the loaded file.`);
    }

    const highlightedTid = userTeam?.cid === confStandings.cid ? userTeam.tid : null;

    if (!confStandings.teams.length) {
      return respond(`No active teams with season records in **${conference}**.`);
    }

    const { state, h2h, games } = buildRace(leagueData, confStandings);
    const lines = confStandings.teams.map(team => {
      const overall = formatRecord(team.wins, team.losses, team.ties);
      const confRec = formatRecord(team.confWins, team.confLosses, team.confTies);
      const marker = team.tid === highlightedTid ? ' ⭐' : '';
      let status = '';
      if (hasClinched(state, h2h, games, team.tid)) status = '  ·  **Clinched**';
      else if (!canQualify(state, h2h, games, team.tid)) status = '  ·  Eliminated';

      return (
        `${rankTag(team.rank)}  **${team.name}** (${team.abbrev})${marker}${status}\n` +
        `**${confRec}** conference  ·  ${overall} overall`
      );
    });

    const embed = card('Standings', { league: leagueData, conference: confStandings.conferenceAbbrev, season: leagueData.gameAttributes.season })
      .setTitle(`${confStandings.conferenceAbbrev} standings`)
      .setDescription(lines.join('\n\n'))
      .setFooter({
        text: 'Top two advance  •  Conference record, then group head-to-head. Further ties stay open.',
      });
    return respond({ embeds: [embed], components: buttons('conference', 'standings', confStandings.conferenceAbbrev, interaction.user.id) });
  },
};
