// ============================================================
//  commands/teamleaderboards.js
// ============================================================

const { card, rankTag, palette } = require('../utils/cards');
const { SlashCommandBuilder } = require('discord.js');
const { getLatestLeagueData, getTeamLeaderboards } = require('../utils/data');

const CATEGORY_MAP = {
  passing_offense: { label: 'Passing Offense', unit: 'Yards per game' },
  rushing_offense: { label: 'Rushing Offense', unit: 'Yards per game' },
  total_offense: { label: 'Total Offense', unit: 'Yards per game' },
  scoring_offense: { label: 'Scoring Offense', unit: 'Points per game' },

  passing_defense: { label: 'Passing Defense', unit: 'Yards per game allowed' },
  rushing_defense: { label: 'Rushing Defense', unit: 'Yards per game allowed' },
  total_defense: { label: 'Total Defense', unit: 'Yards per game allowed' },
  scoring_defense: { label: 'Scoring Defense', unit: 'Points per game allowed' },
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
        .addChoices(
          { name: 'Passing Offense', value: 'passing_offense' },
          { name: 'Rushing Offense', value: 'rushing_offense' },
          { name: 'Total Offense', value: 'total_offense' },
          { name: 'Scoring Offense', value: 'scoring_offense' },
          { name: 'Passing Defense', value: 'passing_defense' },
          { name: 'Rushing Defense', value: 'rushing_defense' },
          { name: 'Total Defense', value: 'total_defense' },
          { name: 'Scoring Defense', value: 'scoring_defense' }
        )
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

    const rows = getTeamLeaderboards(leagueData, stat, 10);

    if (!rows.length) {
      return interaction.editReply(`No team data found for **${meta.label}**.`);
    }

    const lines = rows.map((row) =>
      `${rankTag(row.rank)}  **${row.team}** (${row.abbrev}) — **${row.value.toFixed(1)}**`
    );

    const embed = card('Team leaders', { season: leagueData.gameAttributes?.season, color: palette.gold })
      .setTitle(`${meta.label}`)
      .setDescription(lines.join('\n'))
      .setFooter({ text: meta.unit });

    return interaction.editReply({ embeds: [embed] });
  },
};
