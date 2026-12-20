// ============================================================
//  commands/compareteams.js
// ============================================================

const { card, strengthLine } = require('../utils/cards');
const { fetchStrengthRankings } = require('../utils/currentRankings');
const { SlashCommandBuilder } = require('discord.js');
const {
  getLatestLeagueData,
  getCurrentSeason,
  getLatestTeamSeason,
  getLatestTeamStats,
  getLatestPlayerStats,
  getLatestPosition,
  getTeamName,
  safeNumber,
  formatRecord,
} = require('../utils/data');

function findTeamByAbbrev(leagueData, abbrev) {
  const target = String(abbrev || '').toUpperCase().trim();
  return (leagueData.teams || []).find(
    (t) => !t.disabled && String(t.abbrev || '').toUpperCase() === target
  );
}

const { ordinal, buildTeamRankMaps } = require('../utils/teamRanks');

function topPlayer(roster, statType, currentSeason) {
  const players = roster
    .map((player) => {
      const stats = getLatestPlayerStats(player, currentSeason, false);
      if (!stats) return null;

      let value = 0;
      let extra = '';

      if (statType === 'passer') {
        value = safeNumber(stats.pssYds);
        extra = `${safeNumber(stats.pssYds)} yds, ${safeNumber(stats.pssTD)} TD, ${safeNumber(stats.pssInt)} INT`;
      } else if (statType === 'rusher') {
        value = safeNumber(stats.rusYds);
        extra = `${safeNumber(stats.rusYds)} yds, ${safeNumber(stats.rusTD)} TD`;
      } else if (statType === 'receiver') {
        value = safeNumber(stats.recYds);
        extra = `${safeNumber(stats.recYds)} yds, ${safeNumber(stats.recTD)} TD`;
      } else {
        return null;
      }

      if (value <= 0) return null;

      return {
        name: `${player.firstName || ''} ${player.lastName || ''}`.trim(),
        pos: getLatestPosition(player),
        value,
        extra,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (b.value !== a.value) return b.value - a.value;
      return a.name.localeCompare(b.name);
    });

  return players[0] || null;
}

function buildTeamSummary(team, season, stats) {
  const wins = safeNumber(season?.won);
  const losses = safeNumber(season?.lost);
  const ties = safeNumber(season?.tied);
  const gp = safeNumber(stats?.gp, wins + losses + ties);

  return {
    tid: team.tid,
    name: getTeamName(team),
    abbrev: team.abbrev || '?',
    record: formatRecord(wins, losses, ties),
    ppg: gp > 0 ? safeNumber(stats?.pts) / gp : 0,
    papg: gp > 0 ? safeNumber(stats?.oppPts) / gp : 0,
    passYds: safeNumber(stats?.pssYds),
    passYdsAllowed: safeNumber(stats?.oppPssYds),
    rushYds: safeNumber(stats?.rusYds),
    rushYdsAllowed: safeNumber(stats?.oppRusYds),
  };
}

function fmt(value, decimals = 1) {
  return Number(value).toFixed(decimals);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('compareteams')
    .setDescription('Compare two teams')
    .addStringOption((opt) =>
      opt
        .setName('team1')
        .setDescription('First team abbreviation, e.g. MSU')
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('team2')
        .setDescription('Second team abbreviation, e.g. TTU')
        .setRequired(true)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const leagueData = await getLatestLeagueData();
    if (!leagueData || !leagueData.teams) {
      return interaction.editReply('❌ No league data loaded.');
    }

    const currentSeason = getCurrentSeason(leagueData);

    const team1Abbrev = interaction.options.getString('team1').toUpperCase().trim();
    const team2Abbrev = interaction.options.getString('team2').toUpperCase().trim();

    if (team1Abbrev === team2Abbrev) {
      return interaction.editReply('❌ Pick two different teams.');
    }

    const team1 = findTeamByAbbrev(leagueData, team1Abbrev);
    const team2 = findTeamByAbbrev(leagueData, team2Abbrev);

    if (!team1) {
      return interaction.editReply(`❌ No active team found with abbreviation **${team1Abbrev}**.`);
    }
    if (!team2) {
      return interaction.editReply(`❌ No active team found with abbreviation **${team2Abbrev}**.`);
    }

    const season1 = getLatestTeamSeason(team1, currentSeason);
    const season2 = getLatestTeamSeason(team2, currentSeason);
    const stats1 = getLatestTeamStats(team1, currentSeason, false);
    const stats2 = getLatestTeamStats(team2, currentSeason, false);

    if (!season1 || !stats1) {
      return interaction.editReply(`❌ No current-season data found for **${team1Abbrev}**.`);
    }
    if (!season2 || !stats2) {
      return interaction.editReply(`❌ No current-season data found for **${team2Abbrev}**.`);
    }

    const a = buildTeamSummary(team1, season1, stats1);
    const b = buildTeamSummary(team2, season2, stats2);

    const rankMaps = buildTeamRankMaps(leagueData, currentSeason);
    const strengths = await fetchStrengthRankings(leagueData);

    function teamStats(row) {
      const stat = (label, value, key) => {
        const rank = rankMaps[key].get(row.tid);
        return `${label}  **${value}**${rank ? ` · ${ordinal(rank)}` : ''}`;
      };
      return [
        strengthLine(strengths.get(row.tid)),
        stat('PPG', fmt(row.ppg), 'ppg'),
        stat('Allowed', fmt(row.papg), 'papg'),
        stat('Pass', row.passYds, 'pssYds'),
        stat('Pass D', row.passYdsAllowed, 'passYdsAllowed'),
        stat('Rush', row.rushYds, 'rusYds'),
        stat('Rush D', row.rushYdsAllowed, 'rushYdsAllowed'),
      ].join('\n');
    }

    function leaders(row) {
      const roster = (leagueData.players || []).filter(player => player.tid === row.tid);
      return ['passer', 'rusher', 'receiver'].map(type => {
        const leader = topPlayer(roster, type, currentSeason);
        return leader ? `**${leader.name}** (${leader.pos})  ·  ${leader.extra}` : `No leading ${type}`;
      }).join('\n');
    }

    const embed = card('Matchup', { season: currentSeason, team: team1 })
      .setTitle(`${a.abbrev}  vs  ${b.abbrev}`)
      .addFields(
        ...[a, b].map(row => ({ name: `${row.name}  ·  ${row.record}`, value: teamStats(row), inline: true })),
        ...[a, b].map(row => ({ name: `${row.abbrev} playmakers`, value: leaders(row) })),
      )
      .setFooter({ text: 'National ranks  •  Pass and rush defense show yards allowed' });

    return interaction.editReply({ embeds: [embed] });
  },
};
