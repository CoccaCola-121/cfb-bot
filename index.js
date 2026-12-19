process.on("unhandledRejection", error => {
  console.error("UNHANDLED REJECTION:", error);
});

process.on("uncaughtException", error => {
  console.error("UNCAUGHT EXCEPTION:", error);
});

process.on("beforeExit", (code) => {
  console.log(`PROCESS BEFORE EXIT: code=${code}`);
});

process.on("exit", (code) => {
  console.log(`PROCESS EXIT: code=${code}`);
});

process.on("SIGTERM", () => {
  console.warn("PROCESS RECEIVED SIGTERM");
});

process.on("SIGINT", () => {
  console.warn("PROCESS RECEIVED SIGINT");
});

// ============================================================
//  CFB League Discord Bot  —  index.js
//  Entry point: loads config, registers commands, starts bot
// ============================================================

const {
  Client,
  GatewayIntentBits,
  Events,
  Options,
  Partials,
  MessageFlags,
} = require('discord.js');
const http = require('http');
const { loadCommands } = require('./utils/commands');
require('dotenv').config();
const { handleComponent } = require('./utils/navigation');
const { getLatestLeagueData } = require('./utils/data');

if (process.env.PORT) {
  const port = Number(process.env.PORT);
  const healthServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });

  healthServer.listen(port, () => {
    console.log(`Health server listening on port ${port}`);
  });

  healthServer.on('error', (error) => {
    console.error('HEALTH SERVER ERROR:', error);
  });
}

// ── Create the Discord client ────────────────────────────────
//
// Guild messages power RecruitHQ commit sync and /loadweek export discovery.
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel, Partials.Message],

  // Keep only the bot itself in user/member caches; disable everything
  // else that discord.js otherwise grows unbounded.
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 0,
    ReactionManager: 0,
    PresenceManager: 0,
    VoiceStateManager: 0,
    ThreadManager: 0,
    ThreadMemberManager: 0,
    StageInstanceManager: 0,
    GuildScheduledEventManager: 0,
    GuildStickerManager: 0,
    GuildEmojiManager: 0,
    GuildBanManager: 0,
    GuildInviteManager: 0,
    AutoModerationRuleManager: 0,
    GuildMemberManager: {
      maxSize: 1,
      keepOverLimit: (member) => member.id === member.client.user.id,
    },
    UserManager: {
      maxSize: 1,
      keepOverLimit: (user) => user.id === user.client.user.id,
    },
  }),

  // Periodically sweep anything that does sneak into the caches.
  sweepers: {
    ...Options.DefaultSweeperSettings,
    messages: { interval: 300, lifetime: 60 },
    users: { interval: 3600, filter: () => (u) => u.id !== u.client.user.id },
    guildMembers: { interval: 3600, filter: () => (m) => m.id !== m.client.user.id },
    threads: { interval: 3600, lifetime: 1800 },
  },
});

// ── Load all slash commands from /commands folder ────────────
client.commands = loadCommands();
console.log(`Loaded ${client.commands.size} slash commands.`);

// ── Bot ready ────────────────────────────────────────────────
let loginWatchdog = null;

client.once(Events.ClientReady, () => {
  if (loginWatchdog) {
    clearTimeout(loginWatchdog);
    loginWatchdog = null;
  }

  // Read the weekly export off the gateway thread before the first lookup.
  getLatestLeagueData().catch(error => console.error('League startup load failed:', error));
  console.log(`\n🏈 Bot is online as ${client.user.tag}`);
  console.log(`   Serving ${client.guilds.cache.size} server(s)\n`);

  // One-time memory snapshot so you can see baseline RSS in Railway logs.
  const mu = process.memoryUsage();
  console.log(
    `   Memory  rss=${(mu.rss / 1024 / 1024).toFixed(1)}MB ` +
    `heapUsed=${(mu.heapUsed / 1024 / 1024).toFixed(1)}MB ` +
    `external=${(mu.external / 1024 / 1024).toFixed(1)}MB`
  );
});

client.on('error', (error) => {
  console.error('DISCORD CLIENT ERROR:', error);
});

client.on('warn', (warning) => {
  console.warn('DISCORD CLIENT WARN:', warning);
});

client.on('shardReady', (shardId) => {
  console.log(`DISCORD SHARD READY: ${shardId}`);
});

client.on('shardDisconnect', (event, shardId) => {
  console.warn(
    `DISCORD SHARD DISCONNECT: shard=${shardId} code=${event.code} reason=${event.reason || '(no reason)'}`
  );
});

client.on('shardReconnecting', (shardId) => {
  console.warn(`DISCORD SHARD RECONNECTING: ${shardId}`);
});

client.on('shardResume', (shardId, replayedEvents) => {
  console.log(`DISCORD SHARD RESUMED: ${shardId} replayedEvents=${replayedEvents}`);
});

// Recurring memory log every 5 minutes so you can watch it trend over
// time in the Railway dashboard. Comment out if it's too noisy.
setInterval(() => {
  const mu = process.memoryUsage();
  console.log(
    `[mem] rss=${(mu.rss / 1024 / 1024).toFixed(1)}MB ` +
    `heap=${(mu.heapUsed / 1024 / 1024).toFixed(1)}MB`
  );
}, 5 * 60 * 1000).unref();

// ── Handle slash command interactions ───────────────────────
client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isButton() || interaction.isStringSelectMenu()) {
      await handleComponent(interaction, client.commands);
    } else if (interaction.isChatInputCommand()) {
      const command = client.commands.get(interaction.commandName);
      if (command) await command.execute(interaction);
    }
  } catch (error) {
    console.error('Interaction failed:', interaction.commandName || interaction.customId, error);
    const content = 'Something went wrong loading this view. Please try again.';
    const message = { content, flags: MessageFlags.Ephemeral };
    try {
      if (interaction.replied || (interaction.deferred && interaction.isMessageComponent())) {
        await interaction.followUp(message);
      } else if (interaction.deferred) {
        await interaction.editReply({ content });
      } else {
        await interaction.reply(message);
      }
    } catch (replyError) {
      console.warn('Could not deliver error message:', replyError.message);
    }
  }
});

function isCommitChannel(message) {
  return process.env.RECRUITHQ_SITE_URL && process.env.RECRUITHQ_COMMIT_SECRET &&
    process.env.DISCORD_COMMIT_CHANNEL_ID && message.channelId === process.env.DISCORD_COMMIT_CHANNEL_ID;
}

async function pushCommitMessageToRecruitHQ(message) {

  try {
    const res = await fetch(`${process.env.RECRUITHQ_SITE_URL.replace(/\/+$/, '')}/api/commits/push`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'content-type': 'application/json',
        'x-commit-sync-secret': process.env.RECRUITHQ_COMMIT_SECRET,
      },
      body: JSON.stringify({
        message: {
          id: message.id,
          content: message.content || '',
          embeds: message.embeds?.map((embed) => embed.toJSON ? embed.toJSON() : embed) || [],
          timestamp: message.createdAt?.toISOString(),
          channel_id: message.channelId,
          guild_id: message.guildId,
        },
      }),
    });

    const data = await res.json().catch(() => ({}));
    console.log('RecruitHQ commit push:', data);
  } catch (error) {
    console.error('RecruitHQ commit push failed:', error);
  }
}

client.on('messageCreate', async (message) => {
  if (!isCommitChannel(message) || message.author?.bot) return;
  await pushCommitMessageToRecruitHQ(message);
});

client.on('messageUpdate', async (_oldMessage, newMessage) => {
  // With the message cache disabled, most edits are partials. Only the
  // commit channel needs a REST fetch, and only while sync is configured.
  if (!isCommitChannel(newMessage)) return;
  try {
    if (newMessage.partial) newMessage = await newMessage.fetch();
    if (newMessage.author?.bot) return;
    await pushCommitMessageToRecruitHQ(newMessage);
  } catch (error) {
    console.error('RecruitHQ commit edit push failed:', error);
  }
});

// ── Log in ───────────────────────────────────────────────────
if (!process.env.DISCORD_TOKEN) {
  console.error('Missing required environment variable: DISCORD_TOKEN');
  process.exit(1);
}

function startBot() {
  console.log('Attempting Discord login...');
  loginWatchdog = setTimeout(() => {
    console.warn('DISCORD LOGIN TIMEOUT: 30s elapsed without ready event');
  }, 30 * 1000);

  client.login(process.env.DISCORD_TOKEN).catch((error) => {
    if (loginWatchdog) {
      clearTimeout(loginWatchdog);
      loginWatchdog = null;
    }

    console.error('DISCORD LOGIN FAILED:', error);
    process.exit(1);
  });
}

startBot();
