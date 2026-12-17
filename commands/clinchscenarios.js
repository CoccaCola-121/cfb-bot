const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { CONFERENCE_CHOICES } = require('../config/conferences');
const {
  getLatestLeagueData,
  getConferenceStandings,
  getConferenceLogoUrl,
  getConferenceColor,
  getConferenceAbbrev,
} = require('../utils/data');
const { getUserTeam } = require('../utils/userMap');
const { buildRace, applyOutcome, hasClinched } = require('../utils/conferenceRace');

function combineTerms(a, b) {
  let diff = 0;
  const out = [];

  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) {
      out.push(a[i]);
      continue;
    }
    if (a[i] === -1 || b[i] === -1) return null;
    diff += 1;
    out.push(-1);
    if (diff > 1) return null;
  }

  return diff === 1 ? out : null;
}

function dedupeTerms(terms) {
  const seen = new Set();
  const out = [];
  for (const term of terms) {
    const key = term.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

function termSubsumes(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== -1 && a[i] !== b[i]) return false;
  }
  return true;
}

function minimizeScenarios(terms) {
  let current = dedupeTerms(terms);
  const primes = [];

  while (current.length) {
    const used = new Set();
    const next = [];

    for (let i = 0; i < current.length; i++) {
      for (let j = i + 1; j < current.length; j++) {
        const combined = combineTerms(current[i], current[j]);
        if (!combined) continue;
        used.add(i);
        used.add(j);
        next.push(combined);
      }
    }

    for (let i = 0; i < current.length; i++) {
      if (!used.has(i)) primes.push(current[i]);
    }

    current = dedupeTerms(next);
  }

  const dedupedPrimes = dedupeTerms(primes);
  return dedupedPrimes.filter((term, idx) =>
    !dedupedPrimes.some((other, otherIdx) =>
      idx !== otherIdx &&
      termSubsumes(other, term) &&
      other.some((bit, bitIdx) => bit !== term[bitIdx])
    )
  );
}

function describeOutcome(game, bit, byTid) {
  const winnerTid = bit === 1 ? game.homeTid : game.awayTid;
  const loserTid = bit === 1 ? game.awayTid : game.homeTid;
  const winner = byTid.get(winnerTid);
  const loser = byTid.get(loserTid);
  return `${winner?.abbrev || winnerTid} over ${loser?.abbrev || loserTid}`;
}

function formatScenarioTerms(terms, games, byTid) {
  return minimizeScenarios(terms).map((term) => {
    const parts = [];
    for (let i = 0; i < term.length; i++) {
      if (term[i] === -1) continue;
      parts.push(describeOutcome(games[i], term[i], byTid));
    }
    return parts.length ? parts.join(' + ') : 'Any combination of results';
  });
}

function buildScenarios({ state, h2h, games, nextDay }) {
  const thisWeek = games.filter(game => game.day === nextDay);
  const later = games.filter(game => game.day > nextDay);
  const clinched = new Set();
  const scenarios = new Map();
  for (const tid of state.keys()) {
    if (hasClinched(state, h2h, games, tid)) clinched.add(tid);
    else scenarios.set(tid, []);
  }

  // Continue checking the second berth even after one team has qualified.
  if (thisWeek.length && clinched.size < 2) {
    for (let mask = 0; mask < 2 ** thisWeek.length; mask++) {
      let records = state;
      let results = h2h;
      const term = [];
      for (const [i, game] of thisWeek.entries()) {
        const bit = (mask >> i) & 1;
        term.push(bit);
        const winner = bit ? game.homeTid : game.awayTid;
        ({ state: records, h2h: results } = applyOutcome(records, results, game, winner));
      }
      for (const [tid, terms] of scenarios) {
        if (hasClinched(records, results, later, tid)) terms.push(term);
      }
    }
  }

  const lines = [];
  for (const [tid, team] of state) {
    if (clinched.has(tid)) {
      lines.push(`✅ **${team.abbrev}** has clinched`);
      continue;
    }
    const terms = scenarios.get(tid);
    if (!terms.length) continue;
    const paths = formatScenarioTerms(terms, thisWeek, state);
    lines.push(`**${team.abbrev}** clinches with ${paths.join(' **or** ')}`);
  }
  return lines;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('clinchscenarios')
    .setDescription('Show how teams can clinch a conference championship game berth this week')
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
    if (!leagueData?.teams) {
      return interaction.editReply('❌ No league data loaded.');
    }

    let conferenceArg = interaction.options.getString('conference');
    if (!conferenceArg) {
      const userTeam = await getUserTeam(leagueData, interaction.user.id);
      if (!userTeam) {
        return interaction.editReply(
          '❌ No conference specified and no linked coach found. Pass a conference or run `/iam coach:<your name>` first.'
        );
      }
      conferenceArg = getConferenceAbbrev(leagueData, userTeam.cid);
      if (!conferenceArg) {
        return interaction.editReply(`❌ Could not determine the conference for **${userTeam.abbrev}**.`);
      }
    }

    const confStandings = getConferenceStandings(leagueData, conferenceArg);
    if (!confStandings) {
      return interaction.editReply(`❌ Could not find conference **${conferenceArg}**.`);
    }

    const race = buildRace(leagueData, confStandings);
    const lines = buildScenarios(race);
    if (!lines.length) {
      return interaction.editReply(`No clinch scenarios this week for **${confStandings.conferenceAbbrev}**.`);
    }

    const period = race.nextDay == null ? 'Regular season complete' : `Week ${race.nextDay}`;
    const embed = new EmbedBuilder()
      .setTitle(`Clinch Scenarios — ${confStandings.conferenceAbbrev}`)
      .setColor(getConferenceColor(leagueData, confStandings.conferenceAbbrev))
      .setDescription(lines.join('\n\n').slice(0, 4000))
      .setFooter({
        text: `${period} • Top two advance by conference record and group head-to-head. Later tiebreakers remain unresolved.`,
      });

    const logo = getConferenceLogoUrl(leagueData, confStandings.conferenceAbbrev);
    if (logo) embed.setThumbnail(logo);

    return interaction.editReply({ embeds: [embed] });
  },
};
