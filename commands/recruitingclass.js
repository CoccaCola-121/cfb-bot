// ============================================================
//  commands/recruitingclass.js  — flexible header detection
// ============================================================

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getLatestLeagueData, getCurrentSeason, getTeamName, getTeamLogoUrl, getTeamColor } = require('../utils/data');
const { getUserTeam } = require('../utils/userMap');
const { getTeamClass, RANKS_SHEET_NAME } = require('../utils/recruitingClass');
const { normalizePos } = require('../utils/crootRankings');

function ordinal(n) {
  const num = Number(n); if (!Number.isFinite(num) || num <= 0) return '?';
  const m = num % 100; if (m >= 11 && m <= 13) return `${num}th`;
  switch (num % 10) {
    case 1: return `${num}st`; case 2: return `${num}nd`;
    case 3: return `${num}rd`; default: return `${num}th`;
  }
}

function formatClassRank(rank, tied = false) {
  if (!rank) return '?';
  return tied ? `T-${ordinal(rank)}` : ordinal(rank);
}

function buildPosRankMap(allRecruits) {
  const byPos = new Map();
  for (const r of allRecruits) {
    const pos = normalizePos(r.Pos);
    if (!pos) continue;
    if (!byPos.has(pos)) byPos.set(pos, []);
    byPos.get(pos).push(r);
  }
  const out = new Map();
  for (const [, list] of byPos) {
    list.sort((a, b) => (Number(a.recruitId) || Infinity) - (Number(b.recruitId) || Infinity));
    list.forEach((r, idx) => out.set(r.recruitId, idx + 1));
  }
  return out;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('recruitingclass')
    .setDescription('Show upcoming recruiting class for a team')
    .addStringOption((opt) =>
      opt.setName('team').setDescription('Team abbreviation, e.g. MSU (defaults to your linked team if you ran /iam)').setRequired(false)
    ),

  async execute(interaction) {
    await interaction.deferReply();
    const leagueData = getLatestLeagueData();
    if (!leagueData?.teams) return interaction.editReply('❌ No league data loaded.');

    const currentSeason    = Number(getCurrentSeason(leagueData));
    const recruitSheetName = `${currentSeason} Recruiting`;
    const teamArg = interaction.options.getString('team');
    let abbrev = null;
    let team = null;

    if (teamArg) {
      abbrev = teamArg.toUpperCase().trim();
      team = leagueData.teams.find((t) => !t.disabled && String(t.abbrev || '').toUpperCase() === abbrev);
      if (!team) return interaction.editReply(`❌ No active team with abbreviation **${abbrev}**.`);
    } else {
      team = await getUserTeam(leagueData, interaction.user.id);
      if (!team) {
        return interaction.editReply(
          '❌ No team specified and no linked coach found. ' +
            'Pass a team (e.g. `team: MSU`) or run `/iam coach:<your name>` first.'
        );
      }
      abbrev = String(team.abbrev || '').toUpperCase().trim();
    }

    let recruiting;
    try {
      recruiting = await getTeamClass(leagueData, team);
    } catch (err) {
      return interaction.editReply(`❌ Failed to load sheet data: ${err.message}`);
    }

    const posRankMap = buildPosRankMap(recruiting.allRecruits);
    const teamRecruits = recruiting.commits
      .map((r) => ({
        rank:    Number(r.recruitId) || null,
        name:    r.Name,
        pos:     normalizePos(r.Pos),
        posRank: posRankMap.get(r.recruitId) || null,
        ovr:     r.Ovr,
        pot:     r.Pot,
      }))
      .sort((a, b) => {
        const ra = a.rank ?? Infinity;
        const rb = b.rank ?? Infinity;
        if (ra !== rb) return ra - rb;
        if (b.pot !== a.pot) return (b.pot ?? -1) - (a.pot ?? -1);
        return (b.ovr ?? -1) - (a.ovr ?? -1);
      });

    const fiveStar  = teamRecruits.filter((r) => r.rank && r.rank >= 1   && r.rank <= 25 ).length;
    const fourStar  = teamRecruits.filter((r) => r.rank && r.rank >= 26  && r.rank <= 250).length;
    const threeStar = teamRecruits.filter((r) => r.rank && r.rank >= 251 && r.rank <= 500).length;

    // Leading number = overall rank; OL#1 conveys position rank; no redundant middle "#X"
    const commitLines = teamRecruits.map((r) => {
      const posLabel  = r.posRank ? `${r.pos}#${r.posRank}` : r.pos;
      const rankLabel = r.rank ? `#${r.rank}` : '—';
      return `**${rankLabel}.** ${r.name} — ${posLabel} (${r.ovr ?? '?'}/${r.pot ?? '?'})`;
    });

    let commitsField = '';
    for (const line of commitLines) {
      const next = commitsField ? `${commitsField}\n${line}` : line;
      if (next.length > 1000) { commitsField += '\n*…and more*'; break; }
      commitsField = next;
    }

    const rankStr = formatClassRank(recruiting.rank, recruiting.tied);
    const scoreStr = recruiting.classScore?.toFixed(3) ?? '?';

    // Two-line summary — compact enough to fit mobile without mid-sentence wrap
    const summaryValue = [
      `Commits: **${teamRecruits.length}**  •  Class Rank: **${rankStr}**  •  Class Score: **${scoreStr}**`,
      `5★ **${fiveStar}**  •  4★ **${fourStar}**  •  3★ **${threeStar}**`,
    ].join('\n');

    const embed = new EmbedBuilder()
      .setTitle(`🧢 ${getTeamName(team)} (${abbrev}) — ${recruitSheetName}`)
      .setColor(getTeamColor(team, 0x8e44ad))
      .addFields(
        { name: 'Class Summary', value: summaryValue,            inline: false },
        { name: 'Commits',       value: commitsField || '—',     inline: false },
      )
      .setFooter({ text: `Recruiting + ${RANKS_SHEET_NAME}` })
      .setTimestamp();

    if (recruiting.rank == null) {
      embed.setDescription('Class rank and score are pending an updated 247 ranking.');
    }

    const logo = getTeamLogoUrl(team);
    if (logo) embed.setThumbnail(logo);
    return interaction.editReply({ embeds: [embed] });
  },
};
