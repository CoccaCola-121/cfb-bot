// ============================================================
//  commands/confoverview.js  —  Conference-wide snapshot.
//  Like /teamstats but aggregated over every team in a
//  conference (no recruiting data, just on-field performance).
// ============================================================

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { CONFERENCE_CHOICES } = require('../config/conferences');
const { normalize, getActiveTeamIndex } = require('../utils/sheets');
const { fetchSheetCsvCached: fetchSheetCsv } = require('../utils/sheetCache');
const { getUserTeam } = require('../utils/userMap');
const {
  getLatestLeagueData,
  getCurrentSeason,
  getLatestTeamSeason,
  getLatestTeamStats,
  getTeamName,
  getConferenceStandings,
  getConferenceLogoUrl,
  getConferenceColor,
  getConferenceAbbrev,
  safeNumber,
  formatRecord,
} = require('../utils/data');

const COACH_SHEET_ID  = process.env.NZCFL_COACH_SHEET_ID  || '1OwHRRfBWsZa_gk5YWXWNbb0ij1qHA8wrtbPr9nwHSdY';
const COACH_SHEET_TAB = process.env.NZCFL_COACH_SHEET_TAB || 'Coach';

// Count distinct teams in the conference that have a listed coach on the
// NZCFL Info → Coach sheet. Returns null if the sheet can't be fetched.
async function countCoachedTeams(leagueData, confCid) {
  try {
    const rows = await fetchSheetCsv(COACH_SHEET_ID, COACH_SHEET_TAB);
    if (!Array.isArray(rows) || !rows.length) return null;

    // Same header logic used in /coachleaderboard.
    let hi = -1;
    for (let i = 0; i < Math.min(rows.length, 4); i++) {
      if (rows[i].some(c => {
        const s = String(c || '').toLowerCase();
        return s.includes('coach') && s !== 'coach rankings';
      })) {
        hi = i;
        break;
      }
    }
    if (hi === -1) hi = 1;

    const active = getActiveTeamIndex(leagueData);
    const coachedTeamKeys = new Set();
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const coach = String(r[0] || '').trim();
      const team  = String(r[1] || '').trim();
      if (!coach || !team) continue;
      const match = active.get(normalize(team));
      if (match?.cid === confCid) coachedTeamKeys.add(match.tid);
    }
    return coachedTeamKeys.size;
  } catch {
    return null;
  }
}

function buildTeamRow(team, currentSeason) {
  const seas = getLatestTeamSeason(team, currentSeason);
  const stats = getLatestTeamStats(team, currentSeason, false);
  if (!seas || !stats) return null;

  const wins = safeNumber(seas.won);
  const losses = safeNumber(seas.lost);
  const ties = safeNumber(seas.tied);
  const gp = safeNumber(stats.gp, wins + losses + ties);
  if (gp <= 0) return null;

  const pts = safeNumber(stats.pts);
  const oppPts = safeNumber(stats.oppPts);

  return {
    tid: team.tid,
    abbrev: team.abbrev,
    name: getTeamName(team),
    wins,
    losses,
    ties,
    ppg: pts / gp,
    papg: oppPts / gp,
    pssYds: safeNumber(stats.pssYds),
    rusYds: safeNumber(stats.rusYds),
    sacks: safeNumber(stats.defSk),
    takeaways: safeNumber(stats.defInt) + safeNumber(stats.defFmbRec),
  };
}

function leaderBy(rows, key, { ascending = false } = {}) {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) =>
    ascending ? a[key] - b[key] : b[key] - a[key]
  );
  return sorted[0];
}

function avg(rows, key) {
  if (!rows.length) return 0;
  return rows.reduce((sum, r) => sum + r[key], 0) / rows.length;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('confoverview')
    .setDescription('Conference-wide team stats summary')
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
    if (!leagueData || !leagueData.teams) {
      return interaction.editReply('❌ No league data loaded. Ask a mod to run `/loadweek`.');
    }

    let confAbbrev = interaction.options.getString('conference');
    if (!confAbbrev) {
      const userTeam = await getUserTeam(leagueData, interaction.user.id);
      if (!userTeam) {
        return interaction.editReply(
          '❌ No conference specified and no linked coach found. Pass a conference or run `/iam coach:<your name>` first.'
        );
      }
      confAbbrev = getConferenceAbbrev(leagueData, userTeam.cid);
      if (!confAbbrev) {
        return interaction.editReply(`❌ Could not determine the conference for **${userTeam.abbrev}**.`);
      }
    }
    const conf = getConferenceStandings(leagueData, confAbbrev);
    if (!conf) {
      return interaction.editReply(`❌ Could not find conference **${confAbbrev}**.`);
    }

    confAbbrev = conf.conferenceAbbrev;
    const currentSeason = getCurrentSeason(leagueData);

    const confTeams = (leagueData.teams || []).filter(
      (t) => !t.disabled && t.cid === conf.cid
    );
    if (!confTeams.length) {
      return interaction.editReply(`❌ No active teams found in **${confAbbrev}**.`);
    }

    const rows = confTeams
      .map((team) => buildTeamRow(team, currentSeason))
      .filter(Boolean);
    if (!rows.length) {
      return interaction.editReply(`❌ No current-season data for **${confAbbrev}**.`);
    }

    // Include everyone tied for a top-three spot in /standings.
    const topThree = conf.teams.filter(team => team.rank <= 3);

    const bestOffense     = leaderBy(rows, 'ppg');
    const bestDefense     = leaderBy(rows, 'papg', { ascending: true });
    const bestPassing     = leaderBy(rows, 'pssYds');
    const bestRushing     = leaderBy(rows, 'rusYds');
    const bestSacks       = leaderBy(rows, 'sacks');
    const bestTakeaways   = leaderBy(rows, 'takeaways');

    const leaderBoardLines = topThree.map(r =>
      `**${r.rank}. ${r.name}** (${r.abbrev}) — ${formatRecord(r.wins, r.losses, r.ties)} · Conf ${formatRecord(r.confWins, r.confLosses, r.confTies)}`
    );

    const offenseLines = [
      `Best Offense: **${bestOffense.name}** — ${bestOffense.ppg.toFixed(1)} PPG`,
      `Most Pass Yds: **${bestPassing.name}** — ${bestPassing.pssYds}`,
      `Most Rush Yds: **${bestRushing.name}** — ${bestRushing.rusYds}`,
    ];

    const defenseLines = [
      `Best Defense: **${bestDefense.name}** — ${bestDefense.papg.toFixed(1)} PAPG`,
      `Most Sacks: **${bestSacks.name}** — ${bestSacks.sacks}`,
      `Most Takeaways: **${bestTakeaways.name}** — ${bestTakeaways.takeaways}`,
    ];

    const avgLines = [
      `Avg PPG: **${avg(rows, 'ppg').toFixed(1)}**  •  Avg PAPG: **${avg(rows, 'papg').toFixed(1)}**`,
      `Avg Pass Yds: **${avg(rows, 'pssYds').toFixed(0)}**  •  Avg Rush Yds: **${avg(rows, 'rusYds').toFixed(0)}**`,
    ];

    const coachedCount = await countCoachedTeams(leagueData, conf.cid);
    const coachValue =
      coachedCount === null
        ? 'Coach sheet unavailable'
        : `**${coachedCount}** of **${confTeams.length}** teams have a listed head coach`;

    const embed = new EmbedBuilder()
      .setTitle(`🏟️ ${confAbbrev} — Conference Overview`)
      .setColor(getConferenceColor(leagueData, confAbbrev))
      .addFields(
        {
          name: '🏆 Top Teams',
          value: leaderBoardLines.join('\n'),
          inline: false,
        },
        {
          name: '⚔️ Offense Leaders',
          value: offenseLines.join('\n'),
          inline: false,
        },
        {
          name: '🛡️ Defense Leaders',
          value: defenseLines.join('\n'),
          inline: false,
        },
        {
          name: '📊 Conference Averages',
          value: avgLines.join('\n'),
          inline: false,
        },
        {
          name: '🧢 Coaching',
          value: coachValue,
          inline: false,
        }
      )
      .setFooter({ text: 'Football GM export + NZCFL Info' })
      .setTimestamp();

    const logo = getConferenceLogoUrl(leagueData, confAbbrev);
    if (logo) embed.setThumbnail(logo);

    return interaction.editReply({ embeds: [embed] });
  },
};
