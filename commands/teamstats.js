// ============================================================
//  commands/teamstats.js
// ============================================================

const { buttons, beginView } = require('../utils/navigation');
const { card } = require('../utils/cards');
const { SlashCommandBuilder } = require('discord.js');
const {
  getLatestLeagueData,
  getCurrentSeason,
  getLatestTeamSeason,
  getLatestTeamStats,
  getTeamName,
  getConferenceName,
  formatRecord,
  safeNumber,
  getLiveTeamRecord,
} = require('../utils/data');
const {
  getScholarshipInfo,
} = require('../utils/recruiting');
const { getTeamClass } = require('../utils/recruitingClass');
const { getUserTeam } = require('../utils/userMap');
const {
  fetchCurrentRankings,
  findRankForTeam,
} = require('../utils/currentRankings');

const { ordinal, buildTeamRankMaps } = require('../utils/teamRanks');

// Limit how long a stat card waits for optional sources during
// a sheet outage. A late result can still warm the shared sheet cache.
async function optionalSheet(promise) {
  let timeout;
  try {
    return await Promise.race([
      promise,
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 4500); }),
    ]);
  } catch (error) {
    console.warn('[teamstats] Optional sheet unavailable:', error.message);
    return null;
  } finally {
    clearTimeout(timeout);
  }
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

  async execute(interaction, navigation) {
    const respond = await beginView(interaction, navigation);

    const leagueData = await getLatestLeagueData();
    if (!leagueData || !leagueData.teams) {
      return respond('❌ No league data loaded. Ask a mod to run `/loadweek`.');
    }

    const teamArg = navigation?.key ?? interaction.options.getString('team');
    const currentSeason = Number(getCurrentSeason(leagueData));

    let team = null;
    let query = null;

    if (teamArg) {
      query = teamArg.toUpperCase().trim();
      team = leagueData.teams.find(
        (t) => !t.disabled && String(t.abbrev || '').toUpperCase() === query
      );
      if (!team) {
        return respond(`❌ No active team found with abbreviation **${query}**.`);
      }
    } else {
      team = await getUserTeam(leagueData, interaction.user.id);
      if (!team) {
        return respond(
          '❌ No team specified and no linked coach found. ' +
            'Pass a team (e.g. `team: MSU`) or run `/iam coach:<your name>` first.'
        );
      }
      query = team.abbrev;
    }

    const season = getLatestTeamSeason(team, currentSeason);
    const stats = getLatestTeamStats(team, currentSeason, false);

    if (!season || !stats) {
      return respond(`❌ No current-season data found for **${query}**.`);
    }

    const [scholarshipInfo, rankings, recruitingInfo] = await Promise.all([
      optionalSheet(getScholarshipInfo({ schoolName: team.region, abbrev: team.abbrev })),
      optionalSheet(fetchCurrentRankings()),
      optionalSheet(getTeamClass(leagueData, team)),
    ]);
    const currentRank = findRankForTeam(rankings?.entries, team);
    const rankMaps = buildTeamRankMaps(leagueData, currentSeason);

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

    const metric = (label, value, key) => {
      const rank = rankMaps[key].get(team.tid);
      return `**${value}** ${label}${rank ? `  ·  ${ordinal(rank)}` : ''}`;
    };
    const offense = [
      metric('PPG', ppg.toFixed(1), 'ppg'),
      metric('pass yds', pssYds.toLocaleString('en-US'), 'pssYds'),
      metric('rush yds', rusYds.toLocaleString('en-US'), 'rusYds'),
    ];
    const defense = [
      metric('allowed / game', papg.toFixed(1), 'papg'),
      metric('sacks', sacks, 'sacks'),
      metric('takeaways', takeaways, 'takeaways'),
    ];
    const classRank = formatClassRank(recruitingInfo?.rank, recruitingInfo?.tied);
    const recruiting = [
      `Commits: **${recruitingInfo?.recruitCount ?? '—'}**  ·  Open scholarships: **${scholarshipInfo?.scholarshipsAvailable ?? '—'}**`,
      classRank ? `Class rank **${classRank}**  ·  Score **${recruitingInfo.classScore?.toFixed(3) ?? '—'}**`
        : recruitingInfo ? 'Class ranking pending' : 'Recruiting data unavailable',
    ];
    const confRecord = formatRecord(season.wonConf ?? 0, season.lostConf ?? 0, season.tiedConf ?? 0);
    const embed = card('Team stats', { season: currentSeason, team })
      .setTitle(`${currentRank ? `#${currentRank}  ` : ''}${getTeamName(team)} (${team.abbrev})`)
      .setDescription(`**${formatRecord(wins, losses, ties)}** overall  ·  **${confRecord}** conference  ·  **${streak}**\n${conferenceName}`)
      .addFields(
        { name: 'Offense', value: offense.join('\n'), inline: true },
        { name: 'Defense', value: defense.join('\n'), inline: true },
        { name: 'Recruiting', value: recruiting.join('\n') },
      )
      .setFooter({ text: 'National ranks  •  Regular season stats' });

    return respond({ embeds: [embed], components: buttons('team', 'teamstats', team.abbrev, interaction.user.id) });
  },
};
