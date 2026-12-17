// ============================================================
//  commands/teamstats.js
// ============================================================

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const {
  getLatestLeagueData,
  getCurrentSeason,
  getLatestTeamSeason,
  getLatestTeamStats,
  getTeamName,
  getConferenceName,
  getTeamLogoUrl,
  getTeamColor,
  formatRecord,
  safeNumber,
  getLiveTeamRecord,
} = require('../utils/data');
const {
  getScholarshipInfo,
} = require('../utils/recruiting');
const { getTeamClass, RANKS_SHEET_NAME } = require('../utils/recruitingClass');
const { getUserTeam } = require('../utils/userMap');
const {
  fetchCurrentRankings,
  findRankForTeam,
} = require('../utils/currentRankings');

function ordinal(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '?';

  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1: return `${num}st`;
    case 2: return `${num}nd`;
    case 3: return `${num}rd`;
    default: return `${num}th`;
  }
}

function addCompetitionRanks(items, key, ascending = false) {
  const sorted = [...items].sort((a, b) => {
    if (ascending) {
      if (a[key] !== b[key]) return a[key] - b[key];
    } else {
      if (b[key] !== a[key]) return b[key] - a[key];
    }
    return a.tid - b.tid;
  });

  let rank = 1;
  return sorted.map((item, index) => {
    if (index > 0 && item[key] !== sorted[index - 1][key]) {
      rank = index + 1;
    }
    return { ...item, rank };
  });
}

function buildTeamRankMaps(leagueData, currentSeason) {
  const rows = (leagueData.teams || [])
    .filter((team) => !team.disabled)
    .map((team) => {
      const stats = getLatestTeamStats(team, currentSeason, false);
      const season = getLatestTeamSeason(team, currentSeason);
      if (!stats || !season) return null;

      const gp = safeNumber(
        stats.gp,
        safeNumber(season.won) + safeNumber(season.lost) + safeNumber(season.tied)
      );
      if (gp <= 0) return null;

      return {
        tid: team.tid,
        ppg: safeNumber(stats.pts) / gp,
        papg: safeNumber(stats.oppPts) / gp,
        pssYds: safeNumber(stats.pssYds),
        rusYds: safeNumber(stats.rusYds),
        sacks: safeNumber(stats.defSk),
        takeaways: safeNumber(stats.defInt) + safeNumber(stats.defFmbRec),
      };
    })
    .filter(Boolean);

  function toRankMap(key, ascending = false) {
    const ranked = addCompetitionRanks(rows, key, ascending);
    const map = new Map();
    for (const row of ranked) {
      map.set(row.tid, row.rank);
    }
    return map;
  }

  return {
    ppg: toRankMap('ppg', false),
    papg: toRankMap('papg', true),
    pssYds: toRankMap('pssYds', false),
    rusYds: toRankMap('rusYds', false),
    sacks: toRankMap('sacks', false),
    takeaways: toRankMap('takeaways', false),
  };
}

function formatClassRank(rank, tied = false) {
  if (!rank) return null;
  return tied ? `T-${ordinal(rank)}` : ordinal(rank);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('teamstats')
    .setDescription('Show stats for a team by abbreviation')
    .addStringOption((opt) =>
      opt
        .setName('team')
        .setDescription('Team abbreviation, e.g. MSU (defaults to your linked team if you ran /iam)')
        .setRequired(false)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const leagueData = getLatestLeagueData();
    if (!leagueData || !leagueData.teams) {
      return interaction.editReply('❌ No league data loaded. Ask a mod to run `/loadweek`.');
    }

    const teamArg = interaction.options.getString('team');
    const currentSeason = Number(getCurrentSeason(leagueData));

    let team = null;
    let query = null;

    if (teamArg) {
      query = teamArg.toUpperCase().trim();
      team = leagueData.teams.find(
        (t) => !t.disabled && String(t.abbrev || '').toUpperCase() === query
      );
      if (!team) {
        return interaction.editReply(`❌ No active team found with abbreviation **${query}**.`);
      }
    } else {
      team = await getUserTeam(leagueData, interaction.user.id);
      if (!team) {
        return interaction.editReply(
          '❌ No team specified and no linked coach found. ' +
            'Pass a team (e.g. `team: MSU`) or run `/iam coach:<your name>` first.'
        );
      }
      query = team.abbrev;
    }

    const season = getLatestTeamSeason(team, currentSeason);
    const stats = getLatestTeamStats(team, currentSeason, false);

    if (!season || !stats) {
      return interaction.editReply(`❌ No current-season data found for **${query}**.`);
    }

    let scholarshipInfo = null;
    let recruitingInfo = null;
    let currentRank = null;

    try {
      scholarshipInfo = await getScholarshipInfo({
        schoolName: team.region,
        abbrev: team.abbrev,
      }).catch(() => null);
    } catch (err) {
      console.error('teamstats scholarship fetch error:', err);
    }

    // Current Top-25 rank (from the same sheet /rankings reads).
    // Soft-fails so a sheet outage never blocks the rest of the embed.
    try {
      const { entries } = await fetchCurrentRankings();
      currentRank = findRankForTeam(entries, team);
    } catch (err) {
      console.error('teamstats current-rankings fetch error:', err);
    }

    try {
      recruitingInfo = await getTeamClass(leagueData, team);
    } catch (err) {
      console.error('teamstats recruiting sheet fetch error:', err);
      recruitingInfo = null;
    }

    const rankMaps = buildTeamRankMaps(leagueData, currentSeason);
    const teamLogo = getTeamLogoUrl(team);

    let wins = Number(season.won ?? 0);
    let losses = Number(season.lost ?? 0);
    let ties = Number(season.tied ?? 0);

    if (Number(season.season) === currentSeason) {
      // Use the centralized live record helper which counts each played
      // game exactly once (regular + bowls + playoffs) so we don't
      // double-count games that FGM already includes in season.won/lost.
      const live = getLiveTeamRecord(leagueData, team, currentSeason);
      if (live) {
        wins = live.wins;
        losses = live.losses;
        ties = live.ties;
      }
    }

    const gp = safeNumber(stats.gp, Number(season.won ?? 0) + Number(season.lost ?? 0) + ties);
    const pts = safeNumber(stats.pts);
    const oppPts = safeNumber(stats.oppPts);
    const ppg = gp > 0 ? pts / gp : 0;
    const papg = gp > 0 ? oppPts / gp : 0;

    const pssYds = safeNumber(stats.pssYds);
    const rusYds = safeNumber(stats.rusYds);
    const sacks = safeNumber(stats.defSk);
    const takeaways = safeNumber(stats.defInt) + safeNumber(stats.defFmbRec);

    const streak =
      typeof season.streak === 'number' && season.streak !== 0
        ? `${season.streak > 0 ? 'W' : 'L'}${Math.abs(season.streak)}`
        : 'Even';

    const conferenceName = getConferenceName(leagueData, team.cid ?? season.cid);

    const offenseBits = [
      `PPG: **${ppg.toFixed(1)}** (${ordinal(rankMaps.ppg.get(team.tid))})`,
      `Pass Yds: **${pssYds}** (${ordinal(rankMaps.pssYds.get(team.tid))})`,
      `Rush Yds: **${rusYds}** (${ordinal(rankMaps.rusYds.get(team.tid))})`,
    ];

    const defenseBits = [
      `PAPG: **${papg.toFixed(1)}** (${ordinal(rankMaps.papg.get(team.tid))})`,
      `Sacks: **${sacks}** (${ordinal(rankMaps.sacks.get(team.tid))})`,
      `Takeaways: **${takeaways}** (${ordinal(rankMaps.takeaways.get(team.tid))})`,
    ];

    const recruitingLine1 = [
      `Open Scholarships: **${scholarshipInfo?.scholarshipsAvailable ?? '?'}**`,
      `Commits: **${recruitingInfo?.recruitCount ?? '?'}**`,
    ].join('  •  ');

    const recruitingLine2Parts = [
      `Class Score: **${recruitingInfo?.classScore?.toFixed?.(3) ?? '?'}**`,
    ];
    const formattedClassRank = formatClassRank(recruitingInfo?.rank, recruitingInfo?.tied);
    if (formattedClassRank) {
      recruitingLine2Parts.push(`Class Rank: **${formattedClassRank}**`);
    }
    const recruitingLine2 = recruitingLine2Parts.join('  •  ');

    const recruitingValue = `${recruitingLine1}\n${recruitingLine2}`;

    const rankPrefix = currentRank ? `#${currentRank} ` : '';

    const embed = new EmbedBuilder()
      .setTitle(`${rankPrefix}${getTeamName(team)} (${team.abbrev})`)
      .setColor(getTeamColor(team, 0x1a6b3c))
      .addFields(
        {
          name: '📊 Record',
          value:
            `Overall: **${formatRecord(wins, losses, ties)}**\n` +
            `Conference: **${formatRecord(season.wonConf ?? 0, season.lostConf ?? 0, season.tiedConf ?? 0)}**`,
          inline: false,
        },
        {
          name: '⚔️ Offense',
          value: offenseBits.join('  •  '),
          inline: false,
        },
        {
          name: '🛡️ Defense',
          value: defenseBits.join('  •  '),
          inline: false,
        },
        {
          name: '🧢 Recruiting',
          value: recruitingValue,
          inline: false,
        },
        {
          name: '📅 Context',
          value: [
            `Conference: **${conferenceName}**`,
            `Streak: **${streak}**`,
          ].join('  •  '),
          inline: false,
        }
      )
      .setFooter({
        text: `Football GM export + NZCFL Info + ${RANKS_SHEET_NAME} + Current Rankings`,
      })
      .setTimestamp();

    if (teamLogo) {
      embed.setThumbnail(teamLogo);
    }

    return interaction.editReply({ embeds: [embed] });
  },
};
