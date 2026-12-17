// ============================================================
//  commands/championships.js
// ============================================================

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const {
  getLatestLeagueData,
  getCurrentSeason,
  getTeamName,
  getConferenceName,
  getGameWinnerTid,
  safeNumber,
} = require('../utils/data');
const { REG_SEASON_WEEKS } = require('../utils/weekLabels');
const { normalize } = require('../utils/sheets');
const { NAT_TITLE_ENTRIES, matchesNatTitleAlias } = require('../utils/natTitles');

const MAX_NAT_TITLES_DISPLAY = 15;
const MAX_FIELDS = 25;
const MAX_EMBED_CHARS = 5800;

function seasonYear(s) {
  return Number(s?.season);
}

function teamSeasonRows(leagueData) {
  const rows = [];

  for (const team of leagueData?.teams || []) {
    for (const s of team.seasons || []) {
      const year = seasonYear(s);
      if (!Number.isFinite(year)) continue;

      rows.push({
        team,
        season: s,
        year,
        tid: team.tid,
        teamName: getTeamName(team),
        cid: s.cid ?? team.cid,
        won: safeNumber(s.won),
        lost: safeNumber(s.lost),
        tied: safeNumber(s.tied),
        wonConf: safeNumber(s.wonConf),
        lostConf: safeNumber(s.lostConf),
        tiedConf: safeNumber(s.tiedConf),
        playoffRoundsWon: safeNumber(s.playoffRoundsWon),
      });
    }
  }

  return rows;
}

function pct(w, l, t = 0) {
  const g = w + l + t;
  return g > 0 ? w / g : 0;
}

function compareWinner(a, b) {
  const aPct = pct(a.wonConf, a.lostConf, a.tiedConf);
  const bPct = pct(b.wonConf, b.lostConf, b.tiedConf);

  if (bPct !== aPct) return bPct - aPct;
  if (b.playoffRoundsWon !== a.playoffRoundsWon) return b.playoffRoundsWon - a.playoffRoundsWon;
  if (b.won !== a.won) return b.won - a.won;
  if (a.lost !== b.lost) return a.lost - b.lost;
  return a.teamName.localeCompare(b.teamName);
}

function buildNatChamps(leagueData, currentSeason, coachFilter = null) {
  const rowsByYear = new Map();

  for (const r of teamSeasonRows(leagueData)) {
    if (r.year >= currentSeason) continue;
    if (!rowsByYear.has(r.year)) rowsByYear.set(r.year, []);
    rowsByYear.get(r.year).push(r);
  }

  const champs = [];

  for (const entry of NAT_TITLE_ENTRIES) {
    const year = Number(entry.year);
    const teams = rowsByYear.get(year);
    if (!teams || !teams.length) continue;

    const maxRounds = Math.max(...teams.map((t) => t.playoffRoundsWon));
    if (maxRounds <= 0) continue;

    const champ = teams
      .filter((t) => t.playoffRoundsWon === maxRounds)
      .sort(compareWinner)[0];

    const displayCoach =
      entry.aliases.find((a) => !a.startsWith('@')) || entry.aliases[0] || 'Unknown Coach';

    champs.push({
      year,
      teamName: champ.teamName,
      coach: displayCoach,
      aliases: entry.aliases,
      line: `**${year}** — ${champ.teamName} (${displayCoach})`,
    });
  }

  let out = champs.sort((a, b) => b.year - a.year);

  if (coachFilter) {
    out = out.filter((c) => matchesNatTitleAlias(coachFilter, c.aliases));
  }

  return out;
}

// A berth alone does not confer a title. Use the recorded CCG result,
// including historical season memberships for schools that have since moved.
function conferenceChampions(leagueData, year) {
  const teams = new Map(teamSeasonRows(leagueData)
    .filter(row => row.year === year)
    .map(row => [row.tid, row]));
  const champions = [];
  for (const game of leagueData.games || []) {
    if (Number(game.season) !== year || Number(game.day) !== REG_SEASON_WEEKS + 1) continue;
    const [home, away] = game.teams || [];
    const cid = teams.get(home?.tid)?.cid;
    if (cid == null || cid !== teams.get(away?.tid)?.cid) continue;
    const winner = teams.get(getGameWinnerTid(game));
    if (winner) champions.push(`**${getConferenceName(leagueData, cid)}** — ${winner.teamName}`);
  }
  return champions.sort();
}

function makeFieldsFromGrouped(titledGroups) {
  const fields = [];
  let usedChars = 0;
  let remaining = 0;

  for (const group of titledGroups) {
    const value = group.lines.join('\n') || 'None';
    const fieldChars = group.name.length + value.length;

    if (fields.length >= MAX_FIELDS || usedChars + fieldChars > MAX_EMBED_CHARS) {
      remaining += group.lines.length;
      continue;
    }

    fields.push({
      name: group.name.slice(0, 256),
      value: value.slice(0, 1024),
      inline: false,
    });

    usedChars += fieldChars;
  }

  return { fields, remaining };
}

async function autocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== 'coach') return interaction.respond([]);

  const q = normalize(focused.value);

  const names = [
    ...new Set(NAT_TITLE_ENTRIES.flatMap((e) => e.aliases).filter((a) => !a.startsWith('@'))),
  ]
    .filter((c) => !q || normalize(c).includes(q))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 25)
    .map((c) => ({ name: c, value: c }));

  return interaction.respond(names);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('championships')
    .setDescription('Show championship history')
    .addIntegerOption((opt) =>
      opt
        .setName('year')
        .setDescription('Show recorded conference championship winners for a season')
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('coach')
        .setDescription('Filter national titles by coach')
        .setAutocomplete(true)
        .setRequired(false)
    ),

  autocomplete,

  async execute(interaction) {
    await interaction.deferReply();

    const leagueData = getLatestLeagueData();
    if (!leagueData?.teams) return interaction.editReply('❌ No league data loaded.');

    const year = interaction.options.getInteger('year');
    const coach = interaction.options.getString('coach');

    const currentSeason = Number(getCurrentSeason(leagueData));
    const targetYear = Number.isFinite(year) ? year : null;

    if (targetYear !== null && !coach) {
      const conf = conferenceChampions(leagueData, targetYear);
      if (!conf.length) {
        return interaction.editReply(`❌ No championship data found for **${targetYear}**.`);
      }

      const { fields, remaining } = makeFieldsFromGrouped([
        {
          name: 'Conference Champions',
          lines: conf,
        },
      ]);

      const embed = new EmbedBuilder()
        .setTitle(`Championships — ${targetYear}`)
        .setColor(0xf1c40f)
        .addFields(fields)
        .setTimestamp();

      if (remaining > 0) embed.setFooter({ text: `…and ${remaining} more` });

      return interaction.editReply({ embeds: [embed] });
    }

    const champs = buildNatChamps(leagueData, currentSeason, coach);

    if (!champs.length) {
      return interaction.editReply(
        coach ? `❌ No national titles found for **${coach}**.` : '❌ No national champions found.'
      );
    }

    const display = champs.slice(0, MAX_NAT_TITLES_DISPLAY);
    const footerText = `Showing ${display.length} most recent champions`;

    const embed = new EmbedBuilder()
      .setTitle(coach ? `National Champions — ${coach}` : 'National Champions')
      .setColor(0xf1c40f)
      .setDescription(display.map((c) => c.line).join('\n'))
      .setFooter({ text: footerText })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
