// ============================================================
//  commands/teamleaderboards.js
// ============================================================

const { card, rankTag, palette } = require('../utils/cards');
const { SlashCommandBuilder } = require('discord.js');
const { getLatestLeagueData, getTeamLeaderboards, getTeamName } = require('../utils/data');
const { fetchStrengthRankings } = require('../utils/currentRankings');

const CATEGORY_MAP = {
  passing_offense: { label: 'Passing Offense', unit: 'Yards per game' },
  rushing_offense: { label: 'Rushing Offense', unit: 'Yards per game' },
  total_offense: { label: 'Total Offense', unit: 'Yards per game' },
  scoring_offense: { label: 'Scoring Offense', unit: 'Points per game' },

  passing_defense: { label: 'Passing Defense', unit: 'Yards per game allowed' },
  rushing_defense: { label: 'Rushing Defense', unit: 'Yards per game allowed' },
  total_defense: { label: 'Total Defense', unit: 'Yards per game allowed' },
  scoring_defense: { label: 'Scoring Defense', unit: 'Points per game allowed' },
  sos: { label: 'Strength of Schedule (SOS)', unit: 'League SOS rankings  •  Top 10 including ties' },
  sor: { label: 'Strength of Record (SOR)', unit: 'League SOR rankings  •  Top 10 including ties' },
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('teamleaderboards')
    .setDescription('Show top 10 team stat leaderboards')
    .addStringOption((opt) =>
      opt
        .setName('stat')
        .setDescription('Team leaderboard category')
        .setRequired(true)
        .addChoices(...Object.entries(CATEGORY_MAP).map(([value, { label }]) => ({ name: label, value })))
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const leagueData = await getLatestLeagueData();
    if (!leagueData) {
      return interaction.editReply('❌ No league data loaded.');
    }

    const stat = interaction.options.getString('stat');
    const meta = CATEGORY_MAP[stat];

    if (!meta) {
      return interaction.editReply('❌ Unknown leaderboard category.');
    }

    let lines;
    if (stat === 'sos' || stat === 'sor') {
      const rankings = await fetchStrengthRankings(leagueData);
      lines = [...rankings.values()]
        .filter(row => row[stat] != null && row[stat] <= 10)
        .sort((a, b) => a[stat] - b[stat])
        .map(({ team, [stat]: rank }) => `${rankTag(rank)}  **${getTeamName(team)}** (${team.abbrev})`);
      if (!lines.length) return interaction.editReply(`League ${stat.toUpperCase()} rankings are currently unavailable.`);
    } else {
      const rows = getTeamLeaderboards(leagueData, stat, 10);
      if (!rows.length) return interaction.editReply(`No team data found for **${meta.label}**.`);
      lines = rows.map((row) =>
        `${rankTag(row.rank)}  **${row.team}** (${row.abbrev}) — **${row.value.toFixed(1)}**`
      );
    }

    const embed = card('Team leaders', { season: leagueData.gameAttributes?.season, color: palette.gold })
      .setTitle(meta.label)
      .setDescription(lines.join('\n'))
      .setFooter({ text: meta.unit });

    return interaction.editReply({ embeds: [embed] });
  },
};
