// ============================================================
//  commands/toprecruits.js  — robust header detection
// ============================================================

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getLatestLeagueData, getCurrentSeason } = require('../utils/data');
const { loadRecruits } = require('../utils/recruitingClass');
const { normalizePos } = require('../utils/crootRankings');

const POSITIONS = ['QB','RB','WR','TE','OL','DL','LB','CB','S','K','P'];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('toprecruits')
    .setDescription('Top recruits by position and commitments')
    .addStringOption((opt) =>
      opt.setName('position').setDescription('Position group (default: all top 25)').setRequired(false)
        .addChoices(
          ...POSITIONS.map((p) => ({ name: p, value: p })),
          { name: 'All (top 25)', value: 'ALL' },
        )
    )
    .addIntegerOption((opt) =>
      opt.setName('year').setDescription('Recruiting year (default: current season)').setRequired(false)
    ),

  async execute(interaction) {
    await interaction.deferReply();
    const leagueData = getLatestLeagueData();
    if (!leagueData?.teams) return interaction.editReply('❌ No league data loaded.');

    const currentSeason    = Number(getCurrentSeason(leagueData));
    const targetYear       = interaction.options.getInteger('year') || currentSeason;
    const posFilter        = (interaction.options.getString('position') || 'ALL').toUpperCase();

    let allRecruits;
    try {
      allRecruits = await loadRecruits(leagueData, targetYear);
    } catch (err) {
      return interaction.editReply(`❌ Failed to load sheet data: ${err.message}`);
    }

    const enriched = allRecruits.map((r) => {
      return {
        rank:        Number(r.recruitId) || null,
        name:        r.Name,
        pos:         normalizePos(r.Pos),
        ovr:         r.Ovr,
        pot:         r.Pot,
        commit:      r.commit || 'Uncommitted',
      };
    });

    let filtered = posFilter === 'ALL' ? enriched : enriched.filter((r) => r.pos === posFilter);

    // Future classes can't commit yet — hide "Uncommitted" noise
    if (targetYear > currentSeason) {
      filtered = filtered.filter((r) => {
        const c = String(r.commit || '').trim().toLowerCase();
        return c && c !== 'uncommitted' && c !== 'none' && c !== 'n/a' && c !== '-';
      });
    }

    // Sort by sheet-order rank (col A), then OVR/POT as tiebreakers
    const sorted = filtered.slice().sort((a, b) => {
      const ar = a.rank ?? Infinity;
      const br = b.rank ?? Infinity;
      if (ar !== br) return ar - br;
      if (b.ovr !== a.ovr) return (b.ovr ?? -1) - (a.ovr ?? -1);
      return (b.pot ?? -1) - (a.pot ?? -1);
    });

    const limit = posFilter === 'ALL' ? 25 : 15;
    const top   = sorted.slice(0, limit);

    if (!top.length)
      return interaction.editReply(`No recruiting data found for **${posFilter}** in **${targetYear}**.`);

    const lines = top.map((r, idx) => {
      const rankStr = r.rank ? `#${r.rank}` : 'Unranked';
      return `\`${String(idx + 1).padStart(3)}\` **${r.name}** (${r.pos}) — ${rankStr} | OVR ${r.ovr ?? '?'} | POT ${r.pot ?? '?'} | ${r.commit}`;
    });

    const title = posFilter === 'ALL'
      ? `📋 Top ${limit} Recruits — ${targetYear}`
      : `📋 Top ${limit} ${posFilter} Recruits — ${targetYear}`;

    const embed = new EmbedBuilder()
      .setTitle(title)
      .setColor(0x8e44ad)
      .setDescription(lines.join('\n'))
      .setFooter({ text: 'NZCFL Recruiting' })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
