// ============================================================
// commands/rankings.js
// Current Top 25 from the mock committee rankings sheet "Previous" tab.
// Parsing/fetching lives in utils/currentRankings.js so it can also
// be used by /teamstats (and any other command that needs a team's
// current rank).
// ============================================================

const { card, rankTag, palette } = require('../utils/cards');
const { SlashCommandBuilder } = require('discord.js');
const { getLatestLeagueData } = require('../utils/data');
const { findMatchingTeam } = require('../utils/sheets');
const { fetchCurrentRankings } = require('../utils/currentRankings');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rankings')
    .setDescription('Show the current Top-25 rankings.')
    .addIntegerOption((option) =>
      option
        .setName('limit')
        .setDescription('How many to show (1-25, default 25)')
        .setMinValue(1)
        .setMaxValue(25)
        .setRequired(false)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const limit = interaction.options.getInteger('limit') ?? 25;
    const [{ label, entries }, leagueData] = await Promise.all([
      fetchCurrentRankings({ limit }), getLatestLeagueData(),
    ]);

    if (!entries.length) {
      return interaction.editReply('❌ Could not parse the current rankings tab.');
    }

    const lines = entries.map((entry) => `${rankTag(entry.rank)}  **${entry.name}**`);
    const topTeam = findMatchingTeam(leagueData, entries[0].name);

    const embed = card('Rankings', { team: topTeam, color: palette.gold })
      .setTitle(`Top ${entries.length}  ·  ${label || 'Current Rankings'}`)
      .setDescription(lines.join('\n'));

    return interaction.editReply({ embeds: [embed] });
  },
};
