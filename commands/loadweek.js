const { card, palette } = require('../utils/cards');
const { SlashCommandBuilder } = require('discord.js');
const { invalidateCache: invalidateHistory } = require('../utils/h2h');
const { saveLeagueData } = require('../utils/data');
const { invalidateSheetCache } = require('../utils/sheetCache');
const { requireBotAdmin } = require('../utils/permissions');

const NZCFL_EXPORT_CHANNEL_ID = process.env.NZCFL_EXPORT_CHANNEL_ID || '585595755192909824';
const RECENT_EXPORT_MESSAGE_LIMIT = 50;
const EXPORT_URL_REGEX = /https?:\/\/\S+/gi;

async function downloadExport(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

function isSupportedExportFilename(filename = '') {
  const lower = filename.toLowerCase();
  return lower.endsWith('.json') || lower.endsWith('.json.gz') || lower.endsWith('.gz');
}

function findExportUrlInMessage(message) {
  const attachment = message.attachments.find((item) => isSupportedExportFilename(item.name));
  if (attachment) {
    return {
      url: attachment.url,
      sourceDesc: `📎 ${attachment.name}`,
    };
  }

  const contentUrls = message.content.match(EXPORT_URL_REGEX) || [];
  for (const candidate of contentUrls) {
    const lower = candidate.toLowerCase();
    if (lower.includes('.json') || lower.includes('.gz')) {
      return {
        url: candidate,
        sourceDesc: '🔗 URL from export channel message',
      };
    }
  }

  for (const embed of message.embeds) {
    const candidate = embed.url || embed.data?.url;
    if (!candidate) continue;

    const lower = candidate.toLowerCase();
    if (lower.includes('.json') || lower.includes('.gz')) {
      return {
        url: candidate,
        sourceDesc: '🔗 URL embed from export channel message',
      };
    }
  }

  return null;
}

async function findLatestExportFromChannel(interaction) {
  const channel = await interaction.guild.channels.fetch(NZCFL_EXPORT_CHANNEL_ID);
  if (!channel || !channel.isTextBased()) {
    throw new Error(`Export channel ${NZCFL_EXPORT_CHANNEL_ID} is missing or not text-based.`);
  }

  const messages = await channel.messages.fetch({ limit: RECENT_EXPORT_MESSAGE_LIMIT });
  for (const message of messages.values()) {
    const found = findExportUrlInMessage(message);
    if (found) return found;
  }

  throw new Error(
    `No recent .json, .json.gz, or .gz export found in <#${NZCFL_EXPORT_CHANNEL_ID}>.`
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('loadweek')
    .setDescription('Load a football-gm export from a file, URL, or the latest export-channel post')
    .addAttachmentOption((opt) =>
      opt
        .setName('jsonfile')
        .setDescription('Attach the .json or .json.gz file exported from football-gm')
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('url')
        .setDescription('Or paste a direct URL to the raw JSON / JSON.GZ file')
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('label')
        .setDescription('Label for this save, e.g. Week8')
        .setRequired(false)
    ),

  async execute(interaction) {
    if (!(await requireBotAdmin(interaction, 'load league data'))) return;

    await interaction.deferReply();

    const attachment = interaction.options.getAttachment('jsonfile');
    const url = interaction.options.getString('url');
    const label = interaction.options.getString('label') || `week_${Date.now()}`;

    let upload;
    let sourceDesc;

    try {
      if (attachment) {
        const name = attachment.name.toLowerCase();

        if (!isSupportedExportFilename(name)) {
          return interaction.editReply('❌ File must be `.json` or `.json.gz`.');
        }

        upload = await downloadExport(attachment.url);
        sourceDesc = `📎 ${attachment.name}`;
      } else if (url) {
        upload = await downloadExport(url);
        sourceDesc = '🔗 URL';
      } else {
        const latestExport = await findLatestExportFromChannel(interaction);
        upload = await downloadExport(latestExport.url);
        sourceDesc = `${latestExport.sourceDesc} from <#${NZCFL_EXPORT_CHANNEL_ID}>`;
      }
    } catch (err) {
      return interaction.editReply(`❌ Failed to download the file: ${err.message}`);
    }

    let savedFile, league;
    try {
      ({ filename: savedFile, league } = await saveLeagueData(upload, label));
    } catch (err) {
      console.error('League import failed:', err.message);
      const reason = err instanceof SyntaxError || err.code?.startsWith('Z_')
        ? 'The file contains invalid JSON or gzip data.'
        : err.message;
      return interaction.editReply(`❌ Could not load the export. ${reason}`);
    }
    invalidateSheetCache();
    invalidateHistory();

    const embed = card('Weekly export', { season: league.gameAttributes?.season, color: palette.green })
      .setTitle('League data loaded')
      .setDescription(`**${league.teams.filter(team => !team.disabled).length}** active teams  ·  **${league.games?.length ?? 0}** games`)
      .addFields(
        { name: 'Source', value: sourceDesc, inline: true },
        { name: 'Saved as', value: savedFile, inline: true }
      )
      .setFooter({ text: `Loaded by ${interaction.user.username}` });

    return interaction.editReply({ embeds: [embed] });
  },
};
