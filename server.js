const mc = require('minecraft-protocol');
const Chunk = require('prismarine-chunk')('1.8');
const Vec3 = require('vec3');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path'); 
const log = require('./logger'); 
const { profanity } = require('@2toad/profanity');
const readline = require('readline');
const Long = require('long');
const shortUUID = require('short-uuid');
const pluginManager = require('./pluginManager');
const { get } = require('http');
const { Worker } = require('worker_threads');
const chunkWorker = new Worker('./chunkWorker.js');
const { checkIfUserValid } = require('./AuthLib');
const JSZip = require('jszip');

const generators = {};

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

rl.setPrompt('');
rl.prompt(true);
log.setRl(rl);

const OPS_FILE = 'ops.json';
const BANNED_FILE = 'banned.json';
const SUPERADMINS_FILE = 'superadmins.json';

const BREAKHOST_DIR = './breakhost/';
const SERVERS_CONFIG_FILE = path.join(BREAKHOST_DIR, 'servers.json');

const WORLD_BLOCKS_EXT = '.json';
const WORLD_META_EXT = '_meta.json'; 

let allServers = {}; 
let DEFAULT_SERVER_ID = 'lobby'; 

const isMiniMode = process.argv.includes('--mini');

const options = {
    'online-mode': false,
    'version': 47,
    'server_version': 'bmprotocol-full_3',
    'max-players': 50,
    'name': isMiniMode ? "Server mantanince undergoing..." : 'BHN',
    'greeting': isMiniMode ? "Stay here while we fix some errors..." : 'Welcome to Breakmine\'s offical public server network!',
    'extra': 'Please don\'t greif, spam, or abuse OP powers (if you have them).',
    'motd': isMiniMode ? "Stay here while we fix some errors..." : 'Breakmine\'s offical public server network',
    'port': 25565,
    'censor': true,
    'everyoneOp': false,
    'needsLogin': false,
    'mods': {
        'required': [
            'nullblocks'
        ],
        'allowed': [
            //
        ],
        'anyMod': true // allows any mod to be installed
    }
};

function loadServerConfigs() {
    log.info('Server', `Loading server configurations from ${SERVERS_CONFIG_FILE}`);
    
    if (!fs.existsSync(BREAKHOST_DIR)) {
        fs.mkdirSync(BREAKHOST_DIR);
    }
    
    // Notify player about unread notes after MOTD
    try {
        const data = fs.readFileSync(SERVERS_CONFIG_FILE, 'utf8');
        allServers = JSON.parse(data);

        // 2. Override allServers if in Mini Mode
        if (false) {
            log.warn('Server', 'MINI FLAG ACTIVE: Overriding virtual servers for maintenance.');
            allServers = {
                'maintenance': {
                    name: "Server mantanince undergoing...",
                    motd: "Stay here while we fix some errors...",
                    'max-players': 100,
                    defaultWorld: 'maintenance_world',
                    worlds: ['maintenance_world'],
                    isPrivate: false
                }
            };
        }

        DEFAULT_SERVER_ID = Object.keys(allServers)[0] || 'lobby';
        if (false) DEFAULT_SERVER_ID = 'maintenance';
        log.info('Server', `Loaded ${Object.keys(allServers).length} virtual servers`);
    } catch (e) {
        // ignore
    }

    if (!fs.existsSync(SERVERS_CONFIG_FILE)) {
        log.warn('Server', `Config not found. Creating default ${SERVERS_CONFIG_FILE}`);
        const defaultConfigs = {
            'lobby': {
                name: 'Lobby',
                motd: 'Use /server <name> to join a server',
                'max-players': 50,
                defaultWorld: 'default',
                worlds: ['default'],
                isPrivate: false
            }
        };
        fs.writeFileSync(SERVERS_CONFIG_FILE, JSON.stringify(defaultConfigs, null, 4));
    }

    try {
        const data = fs.readFileSync(SERVERS_CONFIG_FILE, 'utf8');
        allServers = JSON.parse(data);
        DEFAULT_SERVER_ID = Object.keys(allServers)[0] || 'lobby';
        log.info('Server', `Loaded ${Object.keys(allServers).length} virtual servers`);
    } catch (e) {
        log.error('Server', `Error loading servers.json: ${e.message}`);
        process.exit(1);
    }
}

loadServerConfigs();
options.name = allServers[DEFAULT_SERVER_ID].name;
options.motd = allServers[DEFAULT_SERVER_ID].motd;


function loadGenerators() {
    const genDir = path.join(__dirname, 'generators');
    try {
        if (!fs.existsSync(genDir)) fs.mkdirSync(genDir, { recursive: true });
        const files = fs.readdirSync(genDir);
        files.forEach(f => {
            if (!f.endsWith('.js')) return;
            try {
                const g = require(path.join(genDir, f));
                const name = (g && g.name) ? g.name.toLowerCase() : path.basename(f, '.js').toLowerCase();
                if (g && typeof g.createChunkData === 'function') {
                    generators[name] = g;
                    log.info('Generator', `Loaded generator: ${name}`);
                } else {
                    log.warn('Generator', `Skipping ${f}: no createChunkData function`);
                }
            } catch (e) {
                log.error('Generator', `Failed to load ${f}: ${e.message}`);
            }
        });
    } catch (e) {
        log.error('Generator', `Error reading generators directory: ${e.message}`);
    }
}

loadGenerators();

const viewDistance = 4;

function saveServerConfigs() {
    try {
        const dir = path.dirname(SERVERS_CONFIG_FILE);
        if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(SERVERS_CONFIG_FILE, JSON.stringify(allServers, null, 4), 'utf8');
        log.info('Server', `Saved server configurations to ${SERVERS_CONFIG_FILE}`);
    } catch (e) {
        log.error('Server', `Error saving ${SERVERS_CONFIG_FILE}: ${e.message}`);
    }
}

let server = null;

const players = {};
let playersByUsername = {};
let playerUuidMap = {};
let strikes = {};
let ops = loadJSON(OPS_FILE, []); 
let banned = loadJSON(BANNED_FILE, {}); 
let superadmins = loadJSON(SUPERADMINS_FILE, []);
let worldTime = 0; 

const MODS_DIR = path.join(__dirname, 'mods');

class WorldDummy {
    constructor(client) {
        this.client = client;
    }

    getBlockAt(x, y, z) {
        const chunkX = Math.floor(x / 16);
        const chunkZ = Math.floor(z / 16);
        
        // uses existing createChunkData because it handles the cache
        const chunkBuffer = createChunkData(chunkX, chunkZ, this.client.world);
        const chunk = new Chunk();
        chunk.load(chunkBuffer);

        const localX = (x % 16 + 16) % 16;
        const localZ = (z % 16 + 16) % 16;
        
        return chunk.getBlockType(new Vec3(localX, y, localZ));
    }

    setBlockAt(x, y, z, id) {
        placeBlockNoAuth(this.client, {x: x, y: y, z: z}, id);
    }
}

class MinecraftDummy {
    constructor(server, client) {
        this.server = server;
        this.client = client;
        this.world = new WorldDummy(this.client);
        this.networkHandler = {
            sendPacket: (packet) => {
                // not used here
            }
        };
    }

    isSingleplayer() { return false; }

    addMessageToChat(message) {
        this.server.clients.forEach((client) => {
            client.write('chat', {
                message: JSON.stringify({ text: message }),
                position: 1
            });
        });
    }
}

class AddonContext {
    constructor(server, metadata, files) {
        this.minecraft = new MinecraftDummy(server, { world: DEFAULT_SERVER_ID });
        this.metadata = metadata;
        this.files = files;
        this.MixinSystem = AddonContext.MixinSystem;
        this.NotificationSystem = AddonContext.NotificationSystem;
    }

    isServerSide() { return true; }

    static ServerApi = {
        clients: [],
        sendJson(client, json) {
            client.write('chat', {
                message: JSON.stringify({ text: JSON.stringify(json) }),
                position: 3
            });
        }
    };

    static ClientApi = {
        sendJson(json) {
            //
        }
    };

    static MixinSystem = {
        events: new Map(),

        registerEvent(eventName, callback) {
            if (!this.events.has(eventName)) {
                this.events.set(eventName, []);
            }
            this.events.get(eventName).push(callback);
        },

        callEvent(eventName, data) {
            const handlers = this.events.get(eventName);
            if (!handlers) return data;

            let currentData = data;
            for (const handler of handlers) {
                const result = handler(currentData);
                
                if (result && result.data) {
                    currentData = result.data;
                }

                if (result && result.preventOthers) {
                    break;
                }
            }
            return currentData;
        }
    };

    static NotificationSystem = {
        notifications: new Map(),

        registerNotification(eventName, callback) {
            if (!this.notifications.has(eventName)) {
                this.notifications.set(eventName, []);
            }
            this.notifications.get(eventName).push(callback);
        },

        callNotification(eventName, data) {
            const handlers = this.notifications.get(eventName);
            if (!handlers) return;
            for (const handler of handlers) {
                handler(data);
            }
        }
    };

    getFile(filename) { return this.files.get(filename); }
}

async function loadJmfMods() {
    log.info('ModLoader', `Loading .jmf mods from ${MODS_DIR}...`);
    if (!fs.existsSync(MODS_DIR)) fs.mkdirSync(MODS_DIR);

    const files = fs.readdirSync(MODS_DIR).filter(f => f.endsWith('.jmf'));

    for (const file of files) {
        try {
            const data = fs.readFileSync(path.join(MODS_DIR, file));
            const zip = await JSZip.loadAsync(data);
            
            const addonFiles = new Map();
            const fileNames = Object.keys(zip.files);
            for (const name of fileNames) {
                const content = await zip.files[name].async("string");
                addonFiles.set(name, content);
            }

            const modJsonContent = addonFiles.get('mod.json');
            if (!modJsonContent) continue;

            const metadata = JSON.parse(modJsonContent);
            const mainCode = addonFiles.get('main.js');

            if (mainCode) {
                const context = new AddonContext(server, metadata, addonFiles);
                const initMod = new Function('addonContext', mainCode);
                initMod(context);
                
                log.info('ModLoader', `Successfully loaded JMF mod: ${metadata.name}`);
            }
        } catch (e) {
            log.error('ModLoader', `Failed to load JMF mod ${file}: ${e.message}`);
        }
    }
}

loadJmfMods();

const allWorlds = {}; 
const worldPlayerPositions = {};

// Player caching by world and server for efficient lookups
const playersByWorld = {};
const playersByServer = {};

// Chunk caching to avoid regeneration
const chunkCache = {};
const CHUNK_CACHE_MAX = 500; // Cache last 500 chunks per world

// Debounced world saves to batch writes
const dirtyWorlds = new Set();
const worldSaveTimers = {};
const SAVE_DEBOUNCE_MS = 5000; // Save every 5 seconds instead of on every block change 

function getSavePath(filename) {
    if (filename === OPS_FILE || filename === BANNED_FILE) {
        return filename;
    }
    return `worlds/${filename}`;
}

function loadJSON(filename, defaultVal = {}) {
    const path = getSavePath(filename);
    try {
        if (fs.existsSync(path)) {
            return JSON.parse(fs.readFileSync(path, 'utf8'));
        }
    } catch (err) {
        log.error('Loader', `Error loading ${path}: ${err.message}`);
    }
    return defaultVal;
}

function saveJSON(filename, data) {
    const path = getSavePath(filename);
    const dir = path.substring(0, path.lastIndexOf('/'));
    if (dir && dir !== path) {
        fs.mkdirSync(dir, { recursive: true });
    }
    
    // Use async write to avoid blocking event loop
    fs.writeFile(path, JSON.stringify(data, null, 2), 'utf8', (err) => {
        if (err) log.error('Saver', `Error saving ${path}: ${err.message}`);
    });
}

// Helper function to get players in a world
function getPlayersInWorld(worldName) {
    return playersByWorld[worldName] || [];
}

// Helper function to get players on a server
function getPlayersInServer(serverId) {
    return playersByServer[serverId] || [];
}

function getPlayerFriendsPath(username) {
    const dir = path.join('players');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${username}_friends.json`);
}

function loadPlayerFriends(username) {
    try {
        const p = getPlayerFriendsPath(username);
        if (fs.existsSync(p)) {
            return JSON.parse(fs.readFileSync(p, 'utf8'));
        }
    } catch (err) {
        log.error('Loader', `Error loading friends for ${username}: ${err.message}`);
    }
    return {};
}

function savePlayerFriends(username, friendsObj) {
    try {
        const p = getPlayerFriendsPath(username);
        fs.writeFileSync(p, JSON.stringify(friendsObj, null, 2), 'utf8');
    } catch (err) {
        log.error('Saver', `Error saving friends for ${username}: ${err.message}`);
    }
}

function getPlayerNotesPath(username) {
    const dir = path.join('players');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${username}_notes.json`);
}

function loadPlayerNotes(username) {
    try {
        const p = getPlayerNotesPath(username);
        if (fs.existsSync(p)) {
            const d = fs.readFileSync(p, 'utf8');
            return JSON.parse(d);
        }
    } catch (err) {
        log.error('Loader', `Error loading notes for ${username}: ${err.message}`);
    }
    return [];
}

function savePlayerNotes(username, notesArr) {
    try {
        const p = getPlayerNotesPath(username);
        fs.writeFileSync(p, JSON.stringify(notesArr, null, 2), 'utf8');
    } catch (err) {
        log.error('Saver', `Error saving notes for ${username}: ${err.message}`);
    }
}

function getWorldData(worldName, creatingPlayer = null) {
    if (!allWorlds[worldName]) {
        const blockChangesFileName = `${worldName}${WORLD_BLOCKS_EXT}`;
        const blockChanges = loadJSON(blockChangesFileName, {});
        
        const metaFileName = `${worldName}${WORLD_META_EXT}`;
        
        let isDefaultInAnyServer = false;
        Object.values(allServers).forEach(s => {
            if (s.defaultWorld === worldName) isDefaultInAnyServer = true;
        });

        const defaultMetadata = {
            spawnPos: { x: 0.5, y: 4.0, z: 0.5 },
            isPrivate: !isDefaultInAnyServer,
            invitedPlayers: [],
            creator: creatingPlayer,
            generator: 'flat',
            plots: {},
            
            seed: Math.floor(Math.random() * 2147483647)
        };

        const loadedMetadata = loadJSON(metaFileName, defaultMetadata);

        allWorlds[worldName] = {
            blockChanges: blockChanges,
            spawnPos: loadedMetadata.spawnPos,
            isPrivate: loadedMetadata.isPrivate,
            invitedPlayers: loadedMetadata.invitedPlayers || [],
            creator: loadedMetadata.creator,
            generator: loadedMetadata.generator || 'flat',
            seed: (loadedMetadata.seed !== undefined) ? loadedMetadata.seed : defaultMetadata.seed,
            plots: loadedMetadata.plots || {}
        };
        log.info('World', `Loaded "${worldName}"`);
    }
    return allWorlds[worldName];
}

function saveWorldData(worldName) {
    const world = allWorlds[worldName];
    if (!world) return;
    
    // Mark world as dirty
    dirtyWorlds.add(worldName);
    
    // Clear existing timer
    if (worldSaveTimers[worldName]) {
        clearTimeout(worldSaveTimers[worldName]);
    }
    
    // Set new debounced timer
    worldSaveTimers[worldName] = setTimeout(() => {
        saveWorldDataNow(worldName);
        dirtyWorlds.delete(worldName);
        delete worldSaveTimers[worldName];
    }, SAVE_DEBOUNCE_MS);
}

function saveWorldDataNow(worldName) {
    const world = allWorlds[worldName];
    if (world) {
        saveJSON(`${worldName}${WORLD_BLOCKS_EXT}`, world.blockChanges);
        const metadata = {
            spawnPos: world.spawnPos,
            isPrivate: world.isPrivate,
            invitedPlayers: world.invitedPlayers,
            creator: world.creator,
            generator: world.generator || 'flat',
            seed: world.seed,
            plots: world.plots || {}
        };
        saveJSON(`${worldName}${WORLD_META_EXT}`, metadata);
        
        // Clear chunk cache for this world since blocks may have changed
        if (chunkCache[worldName]) {
            chunkCache[worldName] = {};
        }
    }
}


function preloadServerWorlds() {
    Object.values(allServers).forEach(srv => {
        if(srv.worlds) {
            srv.worlds.forEach(w => getWorldData(w));
        }
    });
}
preloadServerWorlds();

function createChunkData(chunkX, chunkZ, worldName) {
    // Check cache first
    const cacheKey = `${worldName}:${chunkX},${chunkZ}`;
    if (chunkCache[worldName] && chunkCache[worldName][cacheKey]) {
        return chunkCache[worldName][cacheKey];
    }

    const worldData = getWorldData(worldName);
    const genName = (worldData && worldData.generator) ? worldData.generator.toLowerCase() : 'flat';
    const gen = generators[genName] || generators['flat'];
    let chunkData;
    
    if (gen && typeof gen.createChunkData === 'function') {
        try {
            chunkData = gen.createChunkData(chunkX, chunkZ, worldName, worldData);
        } catch (e) {
            log.error('Generator', `Generator ${genName} failed for chunk ${chunkX},${chunkZ}: ${e.message}`);
            chunkData = generateDefaultChunk(chunkX, chunkZ, worldName, worldData);
        }
    } else {
        chunkData = generateDefaultChunk(chunkX, chunkZ, worldName, worldData);
    }

    // Cache the chunk
    if (!chunkCache[worldName]) chunkCache[worldName] = {};
    chunkCache[worldName][cacheKey] = chunkData;
    
    // Prevent cache from growing too large
    const worldChunks = Object.keys(chunkCache[worldName]);
    if (worldChunks.length > CHUNK_CACHE_MAX) {
        delete chunkCache[worldName][worldChunks[0]];
    }
    
    return chunkData;
}

function generateDefaultChunk(chunkX, chunkZ, worldName, worldData) {
    const chunk = new Chunk();
    const BLOCK_BEDROCK = 7;
    const BLOCK_DIRT = 3;
    const BLOCK_GRASS = 2;
    const worldBlockChanges = worldData.blockChanges || {};

    for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
            chunk.setBlockType(new Vec3(x, 0, z), BLOCK_BEDROCK);
            chunk.setBlockType(new Vec3(x, 1, z), BLOCK_DIRT);
            chunk.setBlockType(new Vec3(x, 2, z), BLOCK_DIRT);
            chunk.setBlockType(new Vec3(x, 3, z), BLOCK_GRASS);
            
            chunk.setBiome(new Vec3(x, 0, z), 1);
            for (let y = 0; y < 256; y++) {
                chunk.setSkyLight(new Vec3(x, y, z), 15);
                chunk.setBlockLight(new Vec3(x, y, z), 0);
            }
        }
    }

    const minX = chunkX * 16;
    const minZ = chunkZ * 16;

    for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
            for (let y = 0; y < 256; y++) {
                const key = `${minX + x},${y},${minZ + z}`;
                if (worldBlockChanges[key] !== undefined) {
                    const blockType = worldBlockChanges[key] >> 4;
                    const meta = worldBlockChanges[key] & 0xF;
                    chunk.setBlockType(new Vec3(x, y, z), blockType);
                    chunk.setBlockData(new Vec3(x, y, z), meta);
                }
            }
        }
    }
    return chunk.dump();
}

const commands = [];
const unCommands = []; 

class Command {
    constructor(name, help) {
        this.name = name;
        this.help = help;
    }
    execute(sender, args) {}
}

commands.push(new class extends Command {
    constructor() { super('help', 'Lists all available commands'); }
    execute(sender, args) {
        sendMessage(sender, `§2--- ${sender.server || 'BHS_ServerAdmin'}'s commands ---`);
        commands.forEach(cmd => {
            sendMessage(sender, `§b/${cmd.name}§r: §7${cmd.help}`);
        });
    }
}());

function broadcastToWorld(worldName, packet, packetType = 'chat') {
    const worldPlayers = getPlayersInWorld(worldName);
    worldPlayers.forEach(p => {
        p.write(packetType, packet);
    });
}

function placeBlockNoAuth(client, location, id) {
    const currentWorld = getWorldData(client.world);
    
    const newBlockMetadata = 0; 
    const blockTypeAndMetadata = (id << 4) | newBlockMetadata;

    const key = `${location.x},${location.y},${location.z}`;
    currentWorld.blockChanges[key] = blockTypeAndMetadata;
    saveWorldData(client.world);

    // Use cached world players
    broadcastToWorld(client.world, {
        location: location,
        type: blockTypeAndMetadata
    }, 'block_change');
}

function placeBlock(client, location, id) {
    const currentWorld = getWorldData(client.world);
    if (currentWorld.isViewOnly && !client.isAdmin && client.username !== currentWorld.creator) {
        return sendMessage(client, `§c"${currentWorld.name}" is in view-only mode`, 'red');
    }
    
    const plotInfo = getPlotForPosition(currentWorld, location.x, location.z);
    if (plotInfo.plot) {
        const plot = plotInfo.plot;
        const allowed = client.isSuperAdmin || (plot.owner === client.username) || (plot.members && plot.members.includes(client.username));
        if (!allowed) return sendMessage(client, '§cYou do not have permission to build on this plot', 'red');
    }
    const newBlockMetadata = 0; 
    const blockTypeAndMetadata = (id << 4) | newBlockMetadata;

    const key = `${location.x},${location.y},${location.z}`;
    currentWorld.blockChanges[key] = blockTypeAndMetadata;
    saveWorldData(client.world);

    // Use cached world players
    broadcastToWorld(client.world, {
        location: location,
        type: blockTypeAndMetadata
    }, 'block_change');
}


function getPlotForPosition(world, x, z) {
    if (!world) return { plot: null, key: null, px: null, pz: null };
    
    let plotSize = 32;
    if (world.plotSize && Number.isFinite(world.plotSize) && world.plotSize > 0) {
        plotSize = world.plotSize;
    } else {
        const plugin = pluginManager.getPlugin('plots.js') || pluginManager.getPlugin('PlotPlugin');
        try {
            if (plugin && typeof plugin.PLOT_SIZE === 'number') plotSize = plugin.PLOT_SIZE;
        } catch (e) {}
    }
    const px = Math.floor(x / plotSize);
    const pz = Math.floor(z / plotSize);
    const key = `${px},${pz}`;
    const plot = (world.plots && world.plots[key]) ? world.plots[key] : null;
    return { plot, key, px, pz };
}

function getServerNameWithPlot(baseName, worldName, x, z) {
    if (false) return baseName;
    try {
        const world = getWorldData(worldName);
        const plotInfo = getPlotForPosition(world, Math.floor(x), Math.floor(z));
        if (plotInfo && plotInfo.plot) {
            if (plotInfo.plot.owner) {
                const owner = plotInfo.plot.owner;
                const px = plotInfo.px;
                const pz = plotInfo.pz;
                const plotName = plotInfo.plot.name ? `§6${plotInfo.plot.name}§a` : 'unnamed plot';
                return `${baseName} | §a${plotName} (${owner}) ${px},${pz}`;
            } else {
                const px = plotInfo.px;
                const pz = plotInfo.pz;
                return `${baseName} | §eUnclaimed Plot ${px},${pz}`;
            }
        } else if (plotInfo) {
            const px = plotInfo.px;
            const pz = plotInfo.pz;
            return `${baseName} | §eUnclaimed Plot ${px},${pz}`;
        }
    } catch (e) {
        // ignore and fall back to baseName
    }
    return baseName;
}

const STONE = 1;
const GRASS = 2; 
const DIRT = 3;  
const BEDROCK = 7; 
const WATER = 9;
const LAVA = 11;
const SAND = 12;
const AIR = 0;
const LOG = 17;
const LEAVES = 18;
const IRON_ORE = 94;
const GOLD_ORE = 95;
const DIAMOND_ORE = 96;
const TNT = 46;
const NUKE = 70;
const LIVING_BLOCK = 115;

function randomInt(min, max) {
    min = Math.ceil(min);
    max = Math.floor(max);
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

if (true) {

    commands.push(new class extends Command {
        constructor() { super('place', 'Place a structure'); }
        execute(sender, args) {
            if (!sender.write) return sendMessage(sender, "§cConsole cannot place structures");
            if (args.length === 0) {
                return sendMessage(sender, '§cUsage: /place <name> <x> <y> <z>');
            }
            switch (args[0]) {
                case 'server:tree':
                    let x = parseInt(args[1]);
                    let y = parseInt(args[2]);
                    let z = parseInt(args[3]);
                    const height = randomInt(4, 6);
                    for (let totalY = (y + height) - 3; totalY <= y + height; totalY++) {
                        const offsetY = totalY - (y + height); 

                        
                        const radius = Math.floor(1 - offsetY / 2); 

                        
                        for (let totalX = x - radius; totalX <= x + radius; totalX++) {
                            const offsetX = totalX - x;
                            for (let totalZ = z - radius; totalZ <= z + radius; totalZ++) {
                                const offsetZ = totalZ - z;
                                
                                
                                if (Math.abs(offsetX) !== radius || Math.abs(offsetZ) !== radius || (randomInt(0, 2) !== 0 && offsetY !== 0)) {
                                    const leafPos = new Vec3(totalX, totalY, totalZ);

                                    placeBlock(sender, leafPos, LEAVES);
                                }
                            }
                        }
                    }

                    
                    for (let i = 0; i < height; i++) {
                        const logPos = new Vec3(x, y + i, z);
                        placeBlock(sender, logPos, LOG);
                    }

                    break;
            
                default:
                    sendMessage(sender, `No structure by the name "${args[0]}" was found`, 'red');
                    break;
            }
        }
    }());

    commands.push(new class extends Command {
        constructor() { super('server', 'Switch server: /server <name>'); }
        execute(sender, args) {
            if (!sender.write) return sendMessage(sender, "§cConsole cannot switch servers");

            const targetServerId = args[0]?.toLowerCase();

            
            if (!targetServerId || targetServerId === 'list') {
                const list = Object.keys(allServers).map(id => {
                    const srv = allServers[id];
                    const count = getPlayersInServer(id).length;
                    return `§a${id} §7(${count}/${srv['max-players']})`;
                }).join(', ');
                sendMessage(sender, `§eCurrent Server: ${sender.server}`);
                sendMessage(sender, `§eAvailable Servers: ${list}`);
                return;
            }

            const targetServer = allServers[targetServerId];
            if (!targetServer) return sendMessage(sender, `§cServer "${targetServerId}" not found`, 'red');
            if (targetServerId === sender.server) return sendMessage(sender, `§cAlready on ${targetServerId}`, 'red');

            
            if (targetServer.isPrivate && !sender.isAdmin) {
                return sendMessage(sender, '§cThat server is private', 'red');
            }

            
            const posKey = `${sender.server}-${sender.world}`;
            if (!worldPlayerPositions[sender.uuid]) worldPlayerPositions[sender.uuid] = {};
            worldPlayerPositions[sender.uuid][posKey] = {
                x: sender.x, y: sender.y, z: sender.z, yaw: sender.yaw, pitch: sender.pitch
            };

            
            broadcast(`§e${sender.username} switched to server ${targetServerId}`, true, sender.server);

            // Save old world name before changing server
            const oldWorld = sender.world;

            // Update server cache
            if (playersByServer[sender.server]) {
                const idx = playersByServer[sender.server].indexOf(sender);
                if (idx > -1) playersByServer[sender.server].splice(idx, 1);
            }
            sender.server = targetServerId;
            if (!playersByServer[sender.server]) playersByServer[sender.server] = [];
            playersByServer[sender.server].push(sender);
            
            sender.world = targetServer.defaultWorld;

            // Remove from old world cache and notify players in old world
            if (playersByWorld[oldWorld]) {
                const idx = playersByWorld[oldWorld].indexOf(sender);
                if (idx > -1) playersByWorld[oldWorld].splice(idx, 1);
                
                // Notify old world players that this player is leaving
                playersByWorld[oldWorld].forEach(p => {
                    p.write('chat', {
                        message: JSON.stringify({
                            text: JSON.stringify({ type: 'playerdel', uuid: sender.uuid, id: playerUuidMap[sender.uuid] })
                        }),
                        position: 3
                    });
                });
            }

            // Add to new world cache
            if (!playersByWorld[sender.world]) playersByWorld[sender.world] = [];
            playersByWorld[sender.world].push(sender);

            // Determine saved position for this player's new world so we can include plot information
            const newWorldData = getWorldData(sender.world);
            const newPosKey = `${targetServerId}-${sender.world}`;
            const savedPos = (worldPlayerPositions[sender.uuid] && worldPlayerPositions[sender.uuid][newPosKey]) ? worldPlayerPositions[sender.uuid][newPosKey] : newWorldData.spawnPos;

            // Send MOTD name including plot owner/position when applicable
            sender.write('chat', {
                message: JSON.stringify({
                    text: JSON.stringify({
                        type: 'motd-name',
                        name: getServerNameWithPlot(targetServer.name, sender.world, savedPos.x, savedPos.z),
                        motd: targetServer.motd
                    })
                }),
                position: 3
            });

            respawnPlayer(sender, sender.world, savedPos.x, savedPos.y, savedPos.z, savedPos.yaw || 0, savedPos.pitch || 0);

            broadcast(`${sender.username} joined the game`, true, sender.server);
        }
    }());

    commands.push(new class extends Command {
        constructor() { super('world', 'Switch world: /world <action>'); }
        execute(sender, args) {
            if (!sender.write) return sendMessage(sender, "§cConsole cannot switch worlds");
            
            const action = args[0]?.toLowerCase() || 'list';
            const newWorldName = args[1]?.toLowerCase();
            
            const allowedWorlds = allServers[sender.server].worlds || [];

            if (action === 'list') {
                const worldList = allowedWorlds.map(name => {
                    const isPrivate = allWorlds[name]?.isPrivate ?? false;
                    let suffix = isPrivate ? ' §7(private)' : '';
                    return `${name}${suffix}`;
                }).join(', ');
                sendMessage(sender, `Worlds in ${sender.server}:`);
                sendMessage(sender, `${worldList}`);
                return;
            }

            if (action === 'switch' || action === 'go') {
                if (!newWorldName) return sendMessage(sender, '§cUsage: /world switch <worldName> [generator]');

                
                if (!allowedWorlds.includes(newWorldName)) {
                    sendMessage(sender, `Creating "${newWorldName}"`, 'green');
                }

                const isNewWorld = !allWorlds[newWorldName];
                const requestedGenerator = args[2]?.toLowerCase();
                const newWorldData = getWorldData(newWorldName, isNewWorld ? sender.username : null);

                
                if (requestedGenerator) {
                    if (!isNewWorld) {
                        
                        if ((newWorldData.generator || 'flat') !== requestedGenerator) {
                            return sendMessage(sender, `"${newWorldName}" already exists`, 'red');
                        } else {
                            
                            sendMessage(sender, `"${newWorldName}" already uses generator "${requestedGenerator}"`, 'yellow');
                        }
                    } else {
                        
                        if (!generators[requestedGenerator]) {
                            return sendMessage(sender, `§cGenerator "${requestedGenerator}" not found`, 'red');
                        }
                        newWorldData.generator = requestedGenerator;
                        
                        saveWorldData(newWorldName);
                        log.info('World', `Created "${newWorldName}" with generator "${requestedGenerator}"`);
                    }
                }
                try {
                    if (isNewWorld) {
                        if (!allServers[sender.server].worlds) allServers[sender.server].worlds = [];
                        if (!allServers[sender.server].worlds.includes(newWorldName)) {
                            allServers[sender.server].worlds.push(newWorldName);
                            saveServerConfigs();
                            log.info('World', `Added "${newWorldName}" to server ${sender.server} in ${SERVERS_CONFIG_FILE}`);
                        }
                    }
                } catch (e) {
                    log.error('World', `Error adding world to server config: ${e.message}`);
                }
                
                
                const isTargetWorldPrivate = newWorldData.isPrivate;
                const isPlayerInvited = newWorldData.invitedPlayers.includes(sender.username);
                const isPlayerCreator = newWorldData.creator === sender.username; 
                
                if (isTargetWorldPrivate && !sender.isAdmin && !isPlayerInvited && !isPlayerCreator) { 
                    return sendMessage(sender, `§c"${newWorldName}" is private`, 'red');
                }

                
                const posKey = `${sender.server}-${sender.world}`;
                if (!worldPlayerPositions[sender.uuid]) worldPlayerPositions[sender.uuid] = {};
                worldPlayerPositions[sender.uuid][posKey] = {
                    x: sender.x, y: sender.y, z: sender.z, yaw: sender.yaw, pitch: sender.pitch
                };
                
                
                // Update world cache
                if (playersByWorld[sender.world]) {
                    const idx = playersByWorld[sender.world].indexOf(sender);
                    if (idx > -1) playersByWorld[sender.world].splice(idx, 1);
                }
                sender.world = newWorldName;
                if (!playersByWorld[sender.world]) playersByWorld[sender.world] = [];
                playersByWorld[sender.world].push(sender);

                const newPosKey = `${sender.server}-${newWorldName}`;
                const pos = (worldPlayerPositions[sender.uuid] && worldPlayerPositions[sender.uuid][newPosKey]) ? worldPlayerPositions[sender.uuid][newPosKey] : newWorldData.spawnPos;

                respawnPlayer(sender, newWorldName, pos.x, pos.y, pos.z, pos.yaw || 0, pos.pitch || 0);
                return;

            }

            if (action === 'setspawn') {
                const world = getWorldData(newWorldName);
                const x = sender.x;
                const y = sender.y;
                const z = sender.z;
                world.spawnPos = { x: x, y: y, z: z };
                saveWorldData(newWorldName);
                sendMessage(sender, `§e"${newWorldName}" spawn set to ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`, 'yellow');
                return;
            }

            sendMessage(sender, `§cUnknown action: ${action}`, 'red');
            sendMessage(sender, `§cUse list, switch, setprivate, setpublic, setviewonly, seteditable, or setspawn`, 'red');
        }
    }());

    commands.push(new class extends Command {
        constructor() { super('generators', 'List or reload world generators'); }
        execute(sender, args) {
            const action = args[0]?.toLowerCase() || 'list';
            const genDir = path.join(__dirname, 'generators');
            if (action === 'list') {
                const loaded = Object.keys(generators).sort();
                let files = [];
                try { files = fs.readdirSync(genDir).filter(f => f.endsWith('.js')); } catch (e) { files = []; }
                sendMessage(sender, `Generators loaded: ${loaded.length ? loaded.join(', ') : '(none)'}`);
                
                return;
            }

            if (action === 'reload') {
                if (!sender.isAdmin) return sendMessage(sender, '§cPermission denied', 'red');
                
                try {
                    if (fs.existsSync(genDir)) {
                        fs.readdirSync(genDir).forEach(f => {
                            if (!f.endsWith('.js')) return;
                            const p = path.join(genDir, f);
                            delete require.cache[require.resolve(p)];
                        });
                    }
                } catch (e) {
                    log.error('Generator', `Error clearing generator cache: ${e.message}`);
                }
                
                loadGenerators();
                const loaded = Object.keys(generators).sort();
                sendMessage(sender, `Reloaded generators: ${loaded.length ? loaded.join(', ') : '(none)'}`);
                return;
            }

            sendMessage(sender, '§cUsage: /generators list|reload', 'red');
        }
    }());
}

function getFormattedDateTime() {
    const now = new Date();
    const pad = (num) => num.toString().padStart(2, '0');
    const hours = pad(now.getHours());
    const minutes = pad(now.getMinutes());
    const seconds = pad(now.getSeconds());
    const month = pad(now.getMonth() + 1);
    const day = pad(now.getDate());
    const year = now.getFullYear();
    const formattedTime = `${hours}:${minutes}:${seconds}`;
    const formattedDate = `${month}/${day}/${year}`;

    return `${formattedTime}, ${formattedDate}`;
}

const BAN_TEMPLATE = `§cYou are banned from this server!§r\n\n\n§7Banned on:§r TIME\n\n§7Reason:§r REASON`;

commands.push(new class extends Command {
    constructor() { super('ban', 'Bans a player'); }
    execute(sender, args) {
        if (!args[0]) return sendMessage(sender, '§cUsage: /ban <player> <?reason>');
        const targetName = args[0];
        const reason = args.slice(1).join(' ') || 'Not stated';

        // Prevent banning oneself
        if (targetName && targetName === sender.username) {
            sendMessage(sender, '§cCan\'t ban yourself', 'red');
            return;
        }
        // Prevent banning the server owner 'kai' (case-sensitive)
        if (targetName && targetName === 'kai') {
            sendMessage(sender, 'Can\'t ban server owner', 'red');
            return;
        }
        banned[targetName] = {reason: reason, time: getFormattedDateTime()};
        saveJSON(BANNED_FILE, banned);
        const target = playersByUsername[targetName];
        if (target) target.end(BAN_TEMPLATE.replaceAll('REASON', reason).replaceAll('TIME', getFormattedDateTime()));
        broadcastBlue(`§e${targetName} was banned by ${sender.username}`); 
    }
}());

commands.push(new class extends Command {
    constructor() { super('unban', 'Unbans a player'); }
    execute(sender, args) {
        if (!args[0]) return sendMessage(sender, '§cUsage: /unban <player>');
        if (banned[args[0]]) {
            delete banned[args[0]];
            saveJSON(BANNED_FILE, banned);
            broadcast(`§e${args[0]} was unbanned by ${sender.username}`, true);
        } else {
            sendMessage(sender, '§cPlayer is not banned', 'red');
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('kick', 'Kicks a player'); }
    execute(sender, args) {
        if (!args[0]) return sendMessage(sender, '§cUsage: /kick <player> [reason]');
        const target = playersByUsername[args[0]];
        if (target) {
            const reason = args.slice(1).join(' ') || 'Kicked by an operator';
            target.end(`§c${reason}`);
        } else {
            sendMessage(sender, '§cPlayer not found', 'red');
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('op', 'Grants operator status'); }
    execute(sender, args) {
        if (!args[0]) return sendMessage(sender, '§cUsage: /op <player>');
        if (!ops.includes(args[0])) {
            ops.push(args[0]);
            saveJSON(OPS_FILE, ops);
            sendMessage(sender, `§eOpped ${args[0]}`);
            const target = playersByUsername[args[0]];
            if(target) {
                target.isAdmin = true;
                sendMessage(target, '§eYou are now an operator', 'yellow');
            }
        } else {
            sendMessage(sender, '§cPlayer is already an operator', 'red');
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('deop', 'Revokes operator status'); }
    execute(sender, args) {
        if (!args[0]) return sendMessage(sender, '§cUsage: /deop <player>');
        const index = ops.indexOf(args[0]);
        if (index > -1) {
            ops.splice(index, 1);
            const target = playersByUsername[args[0]];
            if (args[0] === sender.username) {
                sendMessage(target, '§eCan\'t revoke operator on yourself', 'red');
                return;
            }
            if (args[0] === 'kai') {
                sendMessage(target, '§eCan\'t revoke operator on server owner', 'red');
                return;
            }
            saveJSON(OPS_FILE, ops);
            sendMessage(sender, `§eDe-opped ${args[0]}`);
            if (target) {
                target.isAdmin = false;
                sendMessage(target, '§eYou are no longer op', 'yellow');
            }
        } else {
            sendMessage(sender, '§cPlayer is not an operator', 'red');
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('sop', 'Grants super admin status'); }
    execute(sender, args) {
        if (!sender.isSuperAdmin) return sendMessage(sender, '§cPermission denied', 'red');
        if (!args[0]) return sendMessage(sender, '§cUsage: /sop <player>');
        if (!superadmins.includes(args[0])) {
            superadmins.push(args[0]);
            saveJSON(SUPERADMINS_FILE, superadmins);
            ops.push(args[0]);
            saveJSON(OPS_FILE, ops);
            sendMessage(sender, `§eGranted super admin to ${args[0]}`);
            const target = playersByUsername[args[0]];
            if(target) {
                target.isSuperAdmin = true;
                target.isAdmin = true;
                sendMessage(target, '§eYou are now a super admin', 'yellow');
            }
        } else {
            sendMessage(sender, '§cPlayer is already a super admin', 'red');
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('dsop', 'Revokes super admin status'); }
    execute(sender, args) {
        if (!sender.isSuperAdmin) return sendMessage(sender, '§cPermission denied', 'red');
        if (!args[0]) return sendMessage(sender, '§cUsage: /dsop <player>');
        const index = superadmins.indexOf(args[0]);
        if (index > -1) {
            superadmins.splice(index, 1);
            const target = playersByUsername[args[0]];
            if (args[0] === sender.username) {
                sendMessage(sender, '§eCan\'t revoke super admin on yourself', 'red');
                return;
            }
            if (args[0] === 'kai') {
                sendMessage(sender, '§eCan\'t revoke super admin on server owner', 'red');
                return;
            }
            saveJSON(SUPERADMINS_FILE, superadmins);
            sendMessage(sender, `§eRevoked super admin from ${args[0]}`);
            if (target) {
                target.isSuperAdmin = false;
                sendMessage(target, '§eYou are no longer a super admin', 'yellow');
            }
        } else {
            sendMessage(sender, '§cPlayer is not a super admin', 'red');
        }
    }
}());

unCommands.push(new class extends Command {
    constructor() { super('gamemode', 'Changes gamemode (0-1)'); }
    execute(sender, args) {
        if (!args[0]) return sendMessage(sender, '§cUsage: /gamemode <mode> [player]');
        
        let mode = -1;
        const modeInput = args[0].toLowerCase();
        if (modeInput === 'survival' || modeInput === '0') mode = 0;
        else if (modeInput === 'creative' || modeInput === '1') mode = 1;
        else if (modeInput === 'adventure' || modeInput === '2') mode = 2;
        else if (modeInput === 'spectator' || modeInput === '3') mode = 3;

        if (mode === -1) return sendMessage(sender, '§cInvalid mode', 'red');

        let target = sender;
        if (args[1]) {
            target = playersByUsername[args[1]];
            if (!target) return sendMessage(sender, '§cPlayer not found', 'red');
        }

        if (!target.write) return sendMessage(sender, "§cConsole cannot have a gamemode");

        target.gameMode = mode;
        target.write('game_state_change', { reason: 3, gameMode: mode });
        
        const isCreative = (mode === 1 || mode === 3);
        const flags = isCreative ? 0x0C : 0x00; 
        target.write('abilities', { flags: flags, flyingSpeed: 0.05, walkingSpeed: 0.1 });
        
        sendMessage(target, `§eGamemode set to ${modeInput}`);
        if (target !== sender) sendMessage(sender, `§eSet ${target.username}'s gamemode to ${modeInput}`, 'yellow');
        
        server.writeToAll('player_list_item', {
            action: 1, 
            data: [{ UUID: target.uuid, gamemode: mode }]
        });
    }
}());

commands.push(new class extends Command {
    constructor() { super('spawn', 'Teleport to world spawn'); }
    execute(sender, args) {
        if (!sender.write) return sendMessage(sender, "§cConsole cannot teleport");
        
        const worldData = getWorldData(sender.world);
        const spawnPos = worldData.spawnPos;
        
        teleport(sender, spawnPos.x, spawnPos.y, spawnPos.z, sender.yaw || 0, sender.pitch || 0);
        sendMessage(sender, `§eTeleported to world spawn`, 'green');
    }
}());

commands.push(new class extends Command {
    constructor() { super('tp', 'Teleports entities'); }
    execute(sender, args) {
        if (args.length < 1) return sendMessage(sender, '§cUsage: /tp <target> or /tp <x> <y> <z>');
        if (!sender.write && args.length < 2) return sendMessage(sender, "§cConsole must specify target");

        let target = sender;
        let x, y, z;
        let yaw = sender.yaw || 0, pitch = sender.pitch || 0;

        if (args.length === 1) { 
            if (!sender.write) return sendMessage(sender, "§cConsole cannot teleport");
            const dest = playersByUsername[args[0]];
            if (!dest) return sendMessage(sender, '§cDestination player not found', 'red');
            if (dest.server !== sender.server) return sendMessage(sender, '§cPlayer not found', 'red');

            x = dest.x; y = dest.y; z = dest.z; yaw = dest.yaw; pitch = dest.pitch;
            sendMessage(sender, `§eTeleported to ${dest.username}`);

        } else if (args.length === 2) { 
            const source = playersByUsername[args[0]];
            const dest = playersByUsername[args[1]];
            if (!source || !dest) return sendMessage(sender, '§cPlayer not found', 'red');
            if (source.server !== dest.server) return sendMessage(sender, '§cPlayer not found', 'red');
            target = source;
            x = dest.x; y = dest.y; z = dest.z; yaw = dest.yaw; pitch = dest.pitch;
            sendMessage(sender, `§eTeleported ${source.username} to ${dest.username}`);

        } else if (args.length === 3) {
            if (!sender.write) return sendMessage(sender, "§cConsole cannot teleport");
            x = parseFloat(args[0]); y = parseFloat(args[1]); z = parseFloat(args[2]);
            sendMessage(sender, `§eTeleported to ${x}, ${y}, ${z}`);

        } else if (args.length === 4) {
            target = playersByUsername[args[0]];
            if (!target) return sendMessage(sender, '§cTarget player not found', 'red');
            x = parseFloat(args[1]); y = parseFloat(args[2]); z = parseFloat(args[3]);
            sendMessage(sender, `§eTeleported ${target.username} to ${x}, ${y}, ${z}`, 'yellow');
        } else {
            return sendMessage(sender, '§cInvalid /tp usage', 'red');
        }
        
        if (target.write) {
            teleport(target, x, y, z, yaw, pitch);
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('bring', 'Bring a player to you: /bring <player>'); }
    execute(sender, args) {
        if (!sender.write) return sendMessage(sender, "§cConsole cannot use bring");
        if (!args[0]) return sendMessage(sender, '§cUsage: /bring <player>');

        const targetName = args[0];
        const target = playersByUsername[targetName];
        
        if (!target) return sendMessage(sender, `§cPlayer "${targetName}" not found`, 'red');
        if (target.server !== sender.server) return sendMessage(sender, '§cPlayer is on a different server', 'red');

        // Logic update: Seamless teleport if in same world, Respawn/Switch if different
        if (target.world === sender.world) {
            teleport(target, sender.x, sender.y, sender.z, sender.yaw || 0, sender.pitch || 0);
        } else {
            respawnPlayer(target, sender.world, sender.x, sender.y, sender.z, sender.yaw || 0, sender.pitch || 0);
        }
        
        sendMessage(sender, `§eBrought ${target.username} to you`, 'yellow');
        sendMessage(target, `§eYou were brought to ${sender.username}`, 'yellow');
    }
}());


if (true) {
    commands.push(new class extends Command {
        constructor() { super('invite', 'Invite to a private world: /invite <player> <world>'); }
        execute(sender, args) {
            if (args.length !== 2) return sendMessage(sender, '§cUsage: /invite <player> <world>');

            const targetName = args[0];
            const worldName = args[1]?.toLowerCase();
            
            const allowedWorlds = allServers[sender.server].worlds || [];
            if (!allowedWorlds.includes(worldName)) return sendMessage(sender, '§cWorld is not on this server', 'red');

            const target = playersByUsername[targetName];
            if (!target) return sendMessage(sender, `§cPlayer "${targetName}" not found`, 'red');
            
            const world = getWorldData(worldName, sender.username); 
            if (!sender.isAdmin && sender.username !== world.creator) {
                return sendMessage(sender, `§cYou do not own "${worldName}"`, 'red');
            }
            if (!world.isPrivate) return sendMessage(sender, `§e"${worldName}" is public`, 'yellow');

            if (world.invitedPlayers.includes(targetName)) return sendMessage(sender, `§cAlready invited`, 'red');

            world.invitedPlayers.push(targetName);
            saveWorldData(worldName);
            
            sendMessage(sender, `§eInvited ${targetName} to "${worldName}"`, 'yellow');
            sendMessage(target, `§aYou have been invited to "${worldName}"`, 'green');
        }
    }());
}

unCommands.push(new class extends Command {
    constructor() { super('time', 'Sets the time'); }
    execute(sender, args) {
        if (!args[0] || !args[1]) return sendMessage(sender, '§cUsage: /time set <value>');
        if (args[0] === 'set') {
            let val = parseInt(args[1]);
            if (args[1] === 'day') val = 1000;
            if (args[1] === 'night') val = 13000;
            if (isNaN(val)) return sendMessage(sender, '§cInvalid time value', 'red');

            worldTime = val % 24000;
            
            server.writeToAll('update_time', { age: [0, 0], time: [0, worldTime] });
            broadcast(`§eTime set to ${val}`);
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('stop', 'Stops the server'); }
    execute(sender, args) {
        if (sender.username === 'BHS_ServerAdmin' && sender.isAdmin && sender.isSuperAdmin) {
            if (args[0] === 'u') {
                gracefulShutdown('Server applying updates, reconnect in a minute...');
            } else {
                gracefulShutdown('Server shutting down...');
            }
        }
    }
}());

commands.push(new class extends Command {
    constructor() { super('welcome', 'Show the welcome message'); }
    execute(sender, args) {
        sender.write('chat', {
            message: JSON.stringify({
                text: JSON.stringify({
                    type: 'message',
                    row1: options.greeting,
                    row2: options.extra
                })
            }),
            position: 3
        });
    }
}());

if (true) {
    commands.push(new class extends Command {
        constructor() { super('note', 'Leave or manage a note'); }
        execute(sender, args) {
            if (!args[0]) return sendMessage(sender, '§cUsage: /note <player> <message> or /note read <user>');

            if (args[0].toLowerCase() === 'read') {
                const fromUser = args[1];
                if (!fromUser) return sendMessage(sender, '§cUsage: /note read <user>');
                const notes = loadPlayerNotes(sender.username) || [];
                const filtered = notes.filter(n => n.from !== fromUser);
                if (filtered.length === notes.length) return sendMessage(sender, `§cNo notes found from ${fromUser}`, 'red');
                savePlayerNotes(sender.username, filtered);
                sendMessage(sender, `§eDeleted notes from ${fromUser}`);
                return;
            }

            // Create note
            const targetName = args[0];
            if (args.length < 2) return sendMessage(sender, '§cUsage: /note <player> <message>');
            const message = args.slice(1).join(' ');
            const notes = loadPlayerNotes(targetName) || [];
            notes.push({ from: sender.username, message: message, ts: Date.now() });
            savePlayerNotes(targetName, notes);

            const target = playersByUsername[targetName];
            if (target && target.write) {
                sendMessage(target, `§eYou have a new note from ${sender.username}. Type /notes to manage`, 'yellow');
            }

            sendMessage(sender, `§eNote saved for ${targetName}`, 'yellow');
        }
    }());

    commands.push(new class extends Command {
        constructor() { super('notes', 'List your notes'); }
        execute(sender, args) {
            const notes = loadPlayerNotes(sender.username) || [];
            if (!notes || notes.length === 0) return sendMessage(sender, '§eYou have no notes', 'yellow');
            sendMessage(sender, `§eYou have ${notes.length} note(s):`, 'yellow');
            notes.forEach(n => {
                sendMessage(sender, `${n.from} - ${n.message}`);
            });
        }
    }());

    commands.push(new class extends Command {
        constructor() { super('notify', 'Send a notification to a player: /notify <player> <message>'); }
        execute(sender, args) {
            if (!sender.isAdmin && !sender.isSuperAdmin) return sendMessage(sender, '§cPermission denied', 'red');
            if (args.length < 2) return sendMessage(sender, '§cUsage: /notify <player> <message>');
            
            const targetName = args[0];
            const message = args.slice(1).join(' ');
            const target = playersByUsername[targetName];
            
            if (!target || !target.write) return sendMessage(sender, `§cPlayer "${targetName}" not found`, 'red');
            
            target.write('chat', {
                message: JSON.stringify({
                    text: JSON.stringify({
                        type: 'message',
                        row1: message,
                        row2: ''
                    })
                }),
                position: 3
            });
            
            sendMessage(sender, `§eNotification sent to ${targetName}`, 'yellow');
        }
    }());

    commands.push(new class extends Command {
        constructor() { super('notifyall', 'Send a notification to all players: /notifyall <message>'); }
        execute(sender, args) {
            if (!sender.isSuperAdmin) return sendMessage(sender, '§cPermission denied', 'red');
            if (args.length < 1) return sendMessage(sender, '§cUsage: /notifyall <message>');
            
            const message = args.join(' ');
            const serverPlayers = getPlayersInServer(sender.server);
            
            serverPlayers.forEach(player => {
                if (player.write) {
                    player.write('chat', {
                        message: JSON.stringify({
                            text: JSON.stringify({
                                type: 'message',
                                row1: message,
                                row2: ''
                            })
                        }),
                        position: 3
                    });
                }
            });
            
            sendMessage(sender, `§eNotification sent to all players on ${sender.server}`, 'yellow');
        }
    }());
}

commands.push(new class extends Command {
    constructor() { super('whisper', 'Sends a private message: /whisper <player> <message>'); }
    execute(sender, args) {
        if (args.length < 2) return sendMessage(sender, '§cUsage: /whisper <player> <message>');

        const targetName = args.shift();
        const msg = args.join(' ');
        const target = playersByUsername[targetName];

        if (!target || !target.write) return sendMessage(sender, `§cPlayer "${targetName}" not found`, 'red');
        
        sendMessage(sender, `§7You whisper to ${targetName}: ${msg}`);
        sendMessage(target, `§7${sender.username} whispers: ${msg}`);
        log.info('Private Message', `${sender.username} -> ${targetName}: ${msg}`);
    }
}());

function getSpawnChunks(x, z) {
    const centerChunkX = Math.floor(x / 16);
    const centerChunkZ = Math.floor(z / 16);

    const chunks = [
        { x: centerChunkX, z: centerChunkZ },
        { x: centerChunkX - 1, z: centerChunkZ },
        { x: centerChunkX, z: centerChunkZ - 1 },
        { x: centerChunkX - 1, z: centerChunkZ - 1 }
    ];
    return chunks;
}

// Function to send the final position packet, effectively teleporting the player
function finalizeTeleport(client) {
    if (!client._targetTeleport) return;

    const { x, y, z, yaw, pitch } = client._targetTeleport;
    client.x = x;
    client.y = y;
    client.z = z;
    client.yaw = yaw;
    client.pitch = pitch;

    // Send the final 'position' packet to teleport the player
    client.write('position', { x, y, z, yaw, pitch, flags: 0 });

    client._waitingForSpawnChunks = false;
    delete client._targetTeleport;
    delete client._spawnChunksNeeded;
    delete client._spawnChunksLoaded;
}

const chunkRequestMap = new Map();

function sendChunkAsync(client, cx, cz) {
    // log.debug('ChunkWorkerStarter', `Loading chunk ${cx},${cz} for world ${client.world}`);
    const key = `${client.world}:${cx},${cz}`;

    let isNewRequest = false;

    if (!chunkRequestMap.has(key)) {
        chunkRequestMap.set(key, []);
        isNewRequest = true;
    }

    const clients = chunkRequestMap.get(key);
    if (!clients.includes(client)) {
        clients.push(client);
    }

    if (isNewRequest) {
        chunkWorker.postMessage({
            cx, cz,
            worldName: client.world,
            worldData: getWorldData(client.world)
        });
    }
}

chunkWorker.on('message', ({ data }) => {

    const chunkInstance = Chunk.fromJson(data.chunkData);
    const clients = chunkRequestMap.get(`${data.worldName}:${data.cx},${data.cz}`);

    if (!clients || clients.length === 0) {
        return; 
    }
    
    clients.forEach(client => {
        if (client.world === data.worldName) {
            client.write('map_chunk', {
                x: data.cx,
                z: data.cz,
                groundUp: true,
                bitMap: 0xFFFF,
                chunkData: chunkInstance.dump()
            });
            client.loadedChunks.add(`${data.cx},${data.cz}`);
            if (client._waitingForSpawnChunks) {
                const chunkKey = `${data.cx},${data.cz}`;
                if (client._spawnChunksNeeded.has(chunkKey)) {
                    client._spawnChunksLoaded.add(chunkKey);
                    
                    // If all 4 spawn chunks are loaded, perform the final teleport
                    if (client._spawnChunksLoaded.size === client._spawnChunksNeeded.size) {
                        finalizeTeleport(client);
                    }
                }
            }
        }
    });
    chunkRequestMap.delete(`${data.worldName}:${data.cx},${data.cz}`);
});

function broadcast(message, yellow = false, serverId = null) {
    const msgObj = { text: message, color: yellow ? 'yellow' : 'white'};
    const pkt = { message: JSON.stringify(msgObj), position: 0 };
    
    if (serverId) {
        // Use cached players by server
        const serverPlayers = getPlayersInServer(serverId);
        serverPlayers.forEach(p => {
            p.write('chat', pkt);
        });
    } else {
        server.writeToAll('chat', pkt);
    }
    log.info('Chat', message.replace(/§./g, ''));
}


function broadcastBlue(message, yellow = false, serverId = null) {
    const msgObj = { text: message, color: 'blue'};
    const pkt = { message: JSON.stringify(msgObj), position: 0 };
    
    if (serverId) {
        // Use cached players by server
        const serverPlayers = getPlayersInServer(serverId);
        serverPlayers.forEach(p => {
            p.write('chat', pkt);
        });
    } else {
        server.writeToAll('chat', pkt);
    }
    log.info('Chat', message.replace(/§./g, ''));
}

function sendMessage(client, message, color = 'white') {
    if (!client.write) {
        log.info('Info', message.replace(/§./g, ''));
        return;
    }
    client.write('chat', { message: JSON.stringify({ text: message, color: color }), position: 1 });
}

function sendMessageToAll(message, color = 'white') {
    log.info('Chat', message.replace(/§./g, ''));
    server.writeToAll('chat', { message: JSON.stringify({ text: message, color: color }), position: 1 });
}

function teleport(client, x, y, z, yaw, pitch) {
    client.x = x; client.y = y; client.z = z;
    client.yaw = yaw; client.pitch = pitch;
    client.write('position', { x: x, y: y, z: z, yaw: yaw, pitch: pitch, flags: 0 });
}

function respawnPlayer(client, worldName, x, y, z, yaw, pitch) {
    // Notify players in old world that client is leaving
    const oldWorldPlayers = getPlayersInWorld(client.world);
    oldWorldPlayers.forEach(p => {
        if (p.id !== client.id) {
            p.write('chat', {
                message: JSON.stringify({ text: JSON.stringify({ type: 'playerdel', uuid: client.uuid, id: playerUuidMap[client.uuid] }) }),
                position: 3
            });
        }
    });

    client.world = worldName;
    client.x = x;
    client.y = y;
    client.z = z;
    client.yaw = yaw;
    client.pitch = pitch;

    client.write('login', {
        entityId: playerUuidMap[client.uuid],
        levelType: 'flat',
        gameMode: client.gameMode,
        dimension: 0,
        difficulty: 1,
        maxPlayers: options['max-players'],
        reducedDebugInfo: false
    });
    
    // Set up state for delayed teleport
    client._targetTeleport = { x, y, z, yaw, pitch };
    client._spawnChunksNeeded = new Set();
    client._spawnChunksLoaded = new Set();
    client._waitingForSpawnChunks = true;

    const spawnChunks = getSpawnChunks(x, z);

    // Request the 4 spawn chunks and add them to the "needed" set
    spawnChunks.forEach(c => {
        const key = `${c.x},${c.z}`;
        client._spawnChunksNeeded.add(key);
        sendChunkAsync(client, c.x, c.z);
    });

    try {
        if (!client.loadedChunks || !(client.loadedChunks instanceof Set)) client.loadedChunks = new Set();
        client.loadedChunks.clear();
        
        // Load the remaining chunks within view distance
        const centerChunkX = Math.floor(x / 16);
        const centerChunkZ = Math.floor(z / 16);
        for (let cx = centerChunkX - viewDistance; cx <= centerChunkX + viewDistance; cx++) {
            for (let cz = centerChunkZ - viewDistance; cz <= centerChunkZ + viewDistance; cz++) {
                const key = `${cx},${cz}`;
                if (client._spawnChunksNeeded.has(key)) continue; // Already requested
                sendChunkAsync(client, cx, cz);
            }
        }
    } catch (e) {
        log.error('Respawn', e.message);
    }
    
    const newWorldPlayers = getPlayersInWorld(client.world);
    newWorldPlayers.forEach(existing => {
        if (existing.id !== client.id) {
            spawnEntity(client, existing);
            spawnEntity(existing, client); 
        }
    });
}

function processChat(client, messageOg) {
    let message = messageOg;
    let messageJson = {type: 0, text: ""};
    try {
        messageJson = JSON.parse(messageOg) ?? {text: ""};
        message = messageJson.text ?? "";
    } catch(e) {
        console.warn(e.stack);
    };

    console.log(messageJson);

    if (messageJson.type === 0) {
        if (message.startsWith('/')) {
            const nonOpCommands = new Set(['help', 'world', 'server', 'tp', 'whisper', 'invite', 'add', 'remove', 'accept', 'plugin', 'group', 'p', 'plot', 'spawn', 'bring', 'note', 'notes']);
            const cleanMsg = message.slice(1);
            const args = cleanMsg.split(' ');
            const cmdName = args.shift();
            let isOpCommand = !nonOpCommands.has(cmdName);

            if (pluginManager.dispatchEvent('onCommand', client.server, client, cmdName, args)) return;

            if (isOpCommand && !client.isAdmin) {
                sendMessage(client, '§cPermission denied', 'red');
                return;
            }

            log.info('Command', `${client.username} issued: ${message}`);

            const cmd = commands.find(c => c.name === cmdName);
            if (cmd) {
                try {
                    cmd.execute(client, args);
                } catch(e) {
                    log.error('Command', e.stack);
                    sendMessage(client, '§cError executing command:', 'red');
                    sendMessage(client, `§c${e.message}`, 'red');
                }
            } else {
                sendMessage(client, '§cUnknown command', 'red');
            }
            return;
        }

        if (pluginManager.dispatchEvent('onChat', client.server, client, message)) return;

        if (options.censor === true) {
            if (profanity.exists(message)) {
                strikes[client.username] = (strikes[client.username] ?? 0) + 1;
            }
            message = profanity.censor(message);
            if (strikes[client.username] >= 5) {
                client.end(`§cKicked for excessive profanity`);
                strikes[client.username] = 0;
                return;
            }
        }

        let prefix = '';
        let bl = client.isSuperAdmin ? '§b«' : client.isAdmin ? '§g«' : '<'; // set player color names
        let br = client.isSuperAdmin ? '»' : client.isAdmin ? '»' : '>';
        let wpx = client.username === 'BHS_ServerAdmin' ? '' : ` (${client.world})`;
        
        const jsonMsg = {
            text: `${prefix}${bl}${client.username}${br}§r${wpx} ${message}`,
            color: "white"
        };
        
        if (client.username === 'BHS_ServerAdmin') {
            server.writeToAll('chat', { message: JSON.stringify(jsonMsg), position: 0 });
            log.info('Chat', `[BHS_ServerAdmin]: ${message}`);
            return;
        }

        const currentWorld = getWorldData(client.world);
        
        if (currentWorld.isPrivate) {
            const worldPlayers = getPlayersInWorld(client.world);
            worldPlayers.forEach(p => {
                p.write('chat', { message: JSON.stringify(jsonMsg), position: 0 });
            });
            log.info('Chat', `[${client.server}/${client.world}] ${client.username}: ${message}`);
        } else {
            const serverPlayers = getPlayersInServer(client.server);
            serverPlayers.forEach(p => {
                p.write('chat', { message: JSON.stringify(jsonMsg), position: 0 });
            });
            log.info('Chat', `[${client.server}] ${client.username}: ${message}`);
        }
    } else if (messageJson.type === 1) {
        const hasAllRequired = options.mods.required.every(reqId => 
            messageJson.mods.some(mod => mod.id === reqId)
        );

        if (!hasAllRequired) {
            return client.end(`This server requires these mods:\n \n${options.mods.required.join(', ')}`);
        }

        // 2. Check if any mod in the list is unauthorized
        const unauthorizedMod = messageJson.mods.find(mod => 
            !options.mods.anyMod && 
            !options.mods.allowed.includes(mod.id) && 
            !options.mods.required.includes(mod.id)
        );

        if (unauthorizedMod) {
            return client.end(`This server does not allow ${unauthorizedMod.name}`);
        }
    }
}

function spawnEntity(receiver, target) {
    if (receiver.world !== target.world) return; 
    
    receiver.write('chat', {
        message: JSON.stringify({
            text: JSON.stringify({
                type: 'spawn',
                id: playerUuidMap[target.uuid],
                uuid: target.uuid,
                username: target.username,
                x: Math.floor(target.x * 32),
                y: Math.floor(target.y * 32),
                z: Math.floor(target.z * 32),
                yaw: target.yaw, pitch: target.pitch,
                current_item: 0, metadata: []
            })
        }),
        position: 3
    });
}

function handleMovement(client, data, hasPos, hasLook, isPlayer = false) {
    if (hasPos) {
        client.x = data.x; 
        client.y = data.y; 
        client.z = data.z;
    }

    if (hasLook) {
        client.yaw = data.yaw; 
        client.pitch = data.pitch;
    }
    
    const packet = {
        entityId: playerUuidMap[client.uuid],
        x: Math.floor(client.x * 32),
        y: Math.floor(client.y * 32),
        z: Math.floor(client.z * 32),
        yaw: client.yaw,
        pitch: client.pitch,
        onGround: data.onGround
    };
    
    if (!isPlayer) {
        const worldPlayers = getPlayersInWorld(client.world);
        worldPlayers.forEach(p => {
            if (p.id !== client.id) {
                p.write('entity_teleport', packet);
            }
        });

        if (hasLook) {
            worldPlayers.forEach(p => {
                if (p.id !== client.id) {
                    p.write('entity_head_rotation', { entityId: playerUuidMap[client.uuid], headYaw: client.yaw });
                }
            });
        }
    }

    AddonContext.NotificationSystem.callNotification('entity-moved', {x: client.x, y: client.y, z: client.z, yaw: client.yaw, pitch: client.pitch});
}

function addFriend(client, friendName) {
    client.friends[friendName] = { accepted: false, username: friendName, requestedByUser: client.username };
    try { savePlayerFriends(client.username, client.friends); } catch (e) { log.error('FriendManager', e.message); }
    return true;
}

function acceptFriend(client, friendName) {
    if (!client.friends[friendName]) client.friends[friendName] = { username: friendName };
    client.friends[friendName].accepted = true;
    const friendClient = playersByUsername[friendName];
    if (friendClient) {
        if (!friendClient.friends[client.username]) {
            friendClient.friends[client.username] = { username: client.username };
        }
        friendClient.friends[client.username].accepted = true;
        try { savePlayerFriends(friendClient.username, friendClient.friends); } catch (e) { log.error('FriendManager', e.message); }
    }

    try { savePlayerFriends(client.username, client.friends); } catch (e) { log.error('FriendManager', e.message); }
    return true;
}

function removeFriend(client, friendName) {
    delete client.friends[friendName];
    try { savePlayerFriends(client.username, client.friends); } catch (e) { log.error('FriendManager', e.message); }
    return true;
}

function enablePlugin(name) {
    pluginManager.enable(name);
}

function disablePlugin(name) {
    pluginManager.disable(name);
}

function getPlugin(name) {
    return pluginManager.getPlugin(name);
}

function getPlugins() {
    return pluginManager.getPlugins();
}

function setPlayerVanish(player, vanish) {
    if (player.isVanished === vanish) return;
    player.isVanished = vanish;
    const worldPlayers = getPlayersInWorld(player.world);
    worldPlayers.forEach(p => {
        if (p.id !== player.id) {
            if (vanish) {
                p.write('entity_destroy', { entityIds: [playerUuidMap[player.uuid]] });
                p.write('chat', {
                    message: JSON.stringify({
                        text: JSON.stringify({
                            type: 'playerdel',
                            uuid: player.uuid,
                            id: playerUuidMap[player.uuid]
                        })
                    }),
                    position: 3
                });
            } else {
                spawnEntity(p, player);
            }
        }
    });
}

const serverUtils = {
    broadcast,
    broadcastToWorld,
    sendMessage,
    sendMessageToAll,
    teleport,
    respawnPlayer,
    getWorldData,
    saveWorldData,
    commands,
    log,
    players,
    playerUuidMap,
    playersByUsername,
    allServers,
    allWorlds,
    disablePlugin,
    enablePlugin,
    getPlugin,
    getPlugins,
    options,
    server,
    addFriend,
    acceptFriend,
    setPlayerVanish,
    removeFriend,
    Command
};
exports.serverUtils = serverUtils;


function strToNum(str) {
    let sum = 0;
    for (let i = 0; i < str.length; i++) {
        sum += str.charCodeAt(i);
    }
    return sum;
}

function mapAngle(angle) {
    let fundamentalAngle = angle % 360;
    if (fundamentalAngle === 0) return -128;
    let scaled = (fundamentalAngle / 360) * 256;
    return Math.floor(scaled) - 128;
}

function wrapAngle(angle) {
    return (((angle % 360) + 360) % 360);
}

function startServer() {
    server = mc.createServer(options);
    pluginManager.init(server, serverUtils);

    // Initialize plugins for each server
    Object.keys(allServers).forEach(serverId => {
        const serverConfig = allServers[serverId];
        const pluginList = serverConfig.plugins || [];
        pluginManager.initializeServerPlugins(serverId, pluginList);
    });

    pluginManager.dispatchEvent('onGameLoad', serverUtils);

    server.writeToAll = (packetName, data) => {
        for (const client of Object.values(server.clients)) {
            client.write(packetName, data);
        }
    };

    setInterval(() => {
        worldTime = (worldTime + 20) % 24000;
        server.writeToAll('update_time', { 
            age: [0, 0], 
            time: [0, worldTime] 
        });
    }, 1000);

    server.on('login', (client) => {
        client.uuid = uuidv4();
        playerUuidMap[client.uuid] = strToNum(shortUUID().fromUUID(client.uuid));
        
        client.server = DEFAULT_SERVER_ID;
        client.health = 20;
        client.friends = loadPlayerFriends(client.username) || {};
        const initialServerConfig = allServers[DEFAULT_SERVER_ID];
        client.world = initialServerConfig.defaultWorld; 
        client.maxPlayers = initialServerConfig['max-players'];
        
        // auth logic
        try {
            if (options.needsLogin) {
                if (!client.authToken) {
                    log.warn('Login', `Client ${client.username} has no token.`);
                    log.warn('Login', `Did you apply the minecraft-protocol patch?`);
                }

                checkIfUserValid(client.username, client.authToken?.slice(0, -1) ?? '').then((isValid) => {
                    if (!isValid) {
                        log.warn(`Login`, `${client.username} is not a valid user (${client?.authToken?.slice(0, -1)})`);
                        client.end(`§cInvalid token!\n\n§rAre you signed in?\nIf you are, don't impersonate others!`);
                    }
                });
            }
        } catch(e) {
            client.end(`§cInternal Server Error`);
        }

        log.info('Login', `${client.username} joined ${client.server}/${client.world}`);
        
        client.isAdmin = ops.includes(client.username);
        client.isSuperAdmin = superadmins.includes(client.username);
        if (!client.isAdmin && options.everyoneOp === true) {
            if (!ops.includes(client.username)) {
                ops.push(client.username);
                saveJSON(OPS_FILE, ops);
            }
            client.isAdmin = true;
        }

        client.worldClass = new MinecraftDummy(server, client);

        if (!AddonContext.ServerApi.clients.includes(client)) {
            AddonContext.ServerApi.clients.push(client);
        }

        let bann = 'Not specified';
        let time = 'Unknown';
        if (banned[client.username] && banned[client.username].reason) {
            bann = banned[client.username].reason;
        }
        if (banned[client.username] && banned[client.username].time) {
            time = banned[client.username].time;
        }
        if (banned[client.username]) return client.end(BAN_TEMPLATE.replaceAll('REASON', bann).replaceAll('TIME', time));

        // prevent multiple logins
        if (playersByUsername[client.username]) {
            return client.end('§cYou are already logged in from another location');
        }

        client.write('chat', {
            message: JSON.stringify({
                text: JSON.stringify({
                    type: 'modlist'
                })
            }),
            position: 3
        });

        const worldData = getWorldData(client.world);
        const posKey = `${client.server}-${client.world}`;
        const savedPos = worldPlayerPositions[client.uuid]?.[posKey];

        client.x = savedPos?.x ?? worldData.spawnPos.x;
        client.y = savedPos?.y ?? worldData.spawnPos.y;
        client.z = savedPos?.z ?? worldData.spawnPos.z;
        client.yaw = savedPos?.yaw ?? 0;
        client.pitch = savedPos?.pitch ?? 0;
        client.gameMode = 1; 

        players[playerUuidMap[client.uuid]] = client;
        playersByUsername[client.username] = client;
        
        // Add to world and server caches
        if (!playersByWorld[client.world]) playersByWorld[client.world] = [];
        playersByWorld[client.world].push(client);
        if (!playersByServer[client.server]) playersByServer[client.server] = [];
        playersByServer[client.server].push(client);

        client.loadedChunks = new Set();
        client.lastChunkX = undefined;
        client.lastChunkZ = undefined;

        
        function sendChunk(cx, cz) {
            const key = `${cx},${cz}`;
            if (!client.loadedChunks.has(key)) {
                sendChunkAsync(client, cx, cz);
            }
        }

        function send_playerbase() {
            let toSend = [];
            
            const serverPlayers = getPlayersInServer(client.server);
            serverPlayers.forEach(player => {
                if (player.isVanished !== true) {
                    toSend.push({username: `${player.username}`, uuid: player.uuid});
                }
            });
            server.writeToAll('chat', {
                message: JSON.stringify({
                    text: JSON.stringify({
                        type: 'playerlist',
                        players: toSend
                    })
                }),
                position: 3
            });
        }

        client.on('keep_alive', (data) => {
            send_playerbase();
        });

        client.write('login', {
            entityId: playerUuidMap[client.uuid],
            levelType: 'flat',
            gameMode: client.gameMode,
            dimension: 0,
            difficulty: 1,
            maxPlayers: client.maxPlayers, 
            reducedDebugInfo: false
        });

        send_playerbase();

        // Set up state for delayed teleport
        client._targetTeleport = { x: client.x, y: client.y, z: client.z, yaw: client.yaw, pitch: client.pitch };
        client._spawnChunksNeeded = new Set();
        client._spawnChunksLoaded = new Set();
        client._waitingForSpawnChunks = true;

        const spawnChunks = getSpawnChunks(client.x, client.z);

        // Request the 4 spawn chunks and add them to the "needed" set
        spawnChunks.forEach(c => {
            const key = `${c.x},${c.z}`;
            client._spawnChunksNeeded.add(key);
        });
        
        try {
            const playerChunkX = Math.floor(client.x / 16);
            const playerChunkZ = Math.floor(client.z / 16);
            for (let x = playerChunkX - viewDistance; x <= playerChunkX + viewDistance; x++) {
                for (let z = playerChunkZ - viewDistance; z <= playerChunkZ + viewDistance; z++) {
                    sendChunk(x, z);
                }
            }
            client.lastChunkX = playerChunkX;
            client.lastChunkZ = playerChunkZ;
        } catch (e) {
            log.error('Chunks', `Error sending initial chunks: ${e.message}`);
        }
        
        const emptySlot = { blockId: -1 };
        client.write('window_items', { windowId: 0, items: Array(45).fill(emptySlot) });

        // Spawn other players in the world
        const initialWorldPlayers = getPlayersInWorld(client.world);
        initialWorldPlayers.forEach(existing => {
            if (existing.id !== client.id) {
                spawnEntity(client, existing);
                spawnEntity(existing, client); 
            }
        });

        if (!pluginManager.dispatchEvent('onMotd', client.server, serverUtils, client, initialServerConfig)) {
            client.write('chat', {
                message: JSON.stringify({
                    text: JSON.stringify({
                        type: 'motd-name',
                        name: getServerNameWithPlot(initialServerConfig.name, client.world, client.x, client.z), 
                        motd: initialServerConfig.motd
                    })
                }),
                position: 3
            });
        }

        try {
            const notes = loadPlayerNotes(client.username) || [];
            if (notes.length === 1) {
                sendMessage(client, `§eYou have 1 unread note, type /notes to view`, 'yellow');
            } else if (notes.length > 1) {
                sendMessage(client, `§eYou have ${notes.length} unread notes, type /notes to view`, 'yellow');
            }
        } catch (e) {
            log.error('Loader', `Error loading notes for ${client.username}: ${e.message}`);
        }

        try {
            const initWorld = getWorldData(client.world);
            const initPlot = getPlotForPosition(initWorld, Math.floor(client.x), Math.floor(client.z));
            client._lastPlotKey = initPlot?.key ?? null;
        } catch (e) {
            client._lastPlotKey = null;
        }

        if (true) pluginManager.dispatchEvent('onLogin', client.server, client, serverUtils);
        
        //join message
        AddonContext.NotificationSystem.callNotification('player-joined', {x: client.x, y: client.y, z: client.z, yaw: client.yaw, pitch: client.pitch});
        broadcast(`§e${client.username} joined the server`, true, client.server);

        client.on('packet', (data) => {
            pluginManager.dispatchEvent('onPacket', client.server, serverUtils, client, data);
            let moved = false;
            if (data?.x && data?.y && data?.z) {
                if (pluginManager.dispatchEvent('onPlayerMove', client.server, serverUtils, client, data) === true) {
                    return;
                }
                const worldPlayers = getPlayersInWorld(client.world);
                worldPlayers.forEach(player => {
                    if (player.username !== client.username) {
                        handleMovement(client, {x: data.x, y: data.y, z: data.z}, true, false);
                    } else {
                        handleMovement(client, {x: data.x, y: data.y, z: data.z}, true, false, true);
                    }
                });
                
                const newChunkX = Math.floor(data.x / 16);
                const newChunkZ = Math.floor(data.z / 16);
                if (newChunkX !== client.lastChunkX || newChunkZ !== client.lastChunkZ) {
                    for (let x = newChunkX - viewDistance; x <= newChunkX + viewDistance; x++) {
                        for (let z = newChunkZ - viewDistance; z <= newChunkZ + viewDistance; z++) {
                            sendChunk(x, z);
                        }
                    }
                    client.lastChunkX = newChunkX;
                    client.lastChunkZ = newChunkZ;
                }

                // Update motd-name for plot owner/position if player moved into a different plot
                try {
                    const worldForPlot = getWorldData(client.world);
                    const plotInfo = getPlotForPosition(worldForPlot, Math.floor(data.x), Math.floor(data.z));
                    const plotKey = plotInfo?.key ?? null;
                    if (client._lastPlotKey !== plotKey) {
                        client._lastPlotKey = plotKey;
                        const baseName = (allServers[client.server] && allServers[client.server].name) ? allServers[client.server].name : options.name;
                        const motdText = (allServers[client.server] && allServers[client.server].motd) ? allServers[client.server].motd : options.motd;
                        client.write('chat', {
                            message: JSON.stringify({
                                text: JSON.stringify({
                                    type: 'motd-name',
                                    name: getServerNameWithPlot(baseName, client.world, data.x, data.z),
                                    motd: motdText
                                })
                            }),
                            position: 3
                        });
                    }
                } catch (e) {}
            } else if (data?.yaw && data?.pitch) {
                if (pluginManager.dispatchEvent('onPlayerRotate', client.server, serverUtils, client, data) === true) {
                    return;
                }
                const worldPlayers = getPlayersInWorld(client.world);
                worldPlayers.forEach(player => {
                    if (player.username !== client.username) {
                        handleMovement(client, {yaw: mapAngle(wrapAngle(data.yaw + 180)), pitch: data.pitch}, false, true);
                    }
                });
            }
            if (data?.heldItem === null || data?.heldItem === undefined) return;

            const location = data.location;
            const heldItem = data.heldItem;

            const currentWorld = getWorldData(client.world);
            if (heldItem && heldItem.blockId >= 0) {
                if (pluginManager.dispatchEvent('onBlockPlace', client.server, client, location, heldItem) === true) {
                    return; 
                }
                if (currentWorld.isViewOnly && !client.isAdmin && client.username !== currentWorld.creator) {
                    return sendMessage(client, `§c"${currentWorld.name}" is in view-only mode`, 'red');
                }

                
                const placePlot = getPlotForPosition(currentWorld, location.x, location.z);
                if (placePlot.plot) {
                    const p = placePlot.plot;
                    const allowed = client.isSuperAdmin || (p.owner === client.username) || (p.members && p.members.includes(client.username));
                    if (!allowed) return sendMessage(client, '§cYou do not have permission to build on this plot', 'red');
                }

                const newBlockType = heldItem.blockId; 
                const newBlockMetadata = heldItem.itemDamage || 0; 
                const blockTypeAndMetadata = (newBlockType << 4) | newBlockMetadata;

                if (client.world === 'default') {
                    if (newBlockType === TNT || newBlockType === NUKE || newBlockType === LIVING_BLOCK) {
                        return sendMessage(client, `That block is disabled due to griefing`, 'red');
                    }
                }

                const key = `${location.x},${location.y},${location.z}`;
                currentWorld.blockChanges[key] = blockTypeAndMetadata;
                saveWorldData(client.world);

                // Use cached world players
                broadcastToWorld(client.world, {
                    location: location,
                    type: blockTypeAndMetadata
                }, 'block_change');

                log.info('Game', `${client.username} placed #${newBlockType} in ${client.world} at ${location.x}, ${location.y}, ${location.z}`);
            }
        });

        client.on('block_dig', (data) => {
            const currentWorld = getWorldData(client.world);
            if (data.status === 2) { 
                if (currentWorld.isViewOnly && !client.isAdmin && client.username !== currentWorld.creator) {
                    return sendMessage(client, `§c"${currentWorld.name}" is in view-only mode`, 'red');
                }
                
                const digPlot = getPlotForPosition(currentWorld, data.location.x, data.location.z);
                if (digPlot.plot) {
                    const p = digPlot.plot;
                    const allowed = client.isSuperAdmin || (p.owner === client.username) || (p.members && p.members.includes(client.username)) || client.isAdmin;
                    if (!allowed) return sendMessage(client, '§cYou do not have permission to break blocks on this plot', 'red');
                }
                pluginManager.dispatchEvent('onBlockBreak', client.server, client, data.location);
                const key = `${data.location.x},${data.location.y},${data.location.z}`;
                delete currentWorld.blockChanges[key]; 
                saveWorldData(client.world);
                
                // Use cached world players
                broadcastToWorld(client.world, { location: data.location, type: 0 }, 'block_change');
            }
        });

        client.on('player', () => {}); 
        client.on('chat', (data) => {
            try {
                const json = JSON.parse(data.message);
                if (json.type === 'attack') {
                    let victim = players[json.targetId];
                    if (!victim) {
                        log.warn(`PvP`, `Player ${json.targetId} doesn't exist`);
                        return;
                    }
                    if (victim) {
                        victim.health = (victim.health || 20) - 2;
                        log.info(`PvP`, `${victim.username} got hurt, now at ${victim.health} HP`);

                        const worldPlayers = getPlayersInWorld(client.world);

                        if (victim.health <= 0) {
                            victim.write('chat', {
                                message: JSON.stringify({
                                    text: JSON.stringify({
                                        type: "kill",
                                        message: `was killed by ${json.attacker ?? "<unknown user>"}`
                                    })
                                }),
                                position: 3
                            });
                        }

                        worldPlayers.forEach(p => {
                            if (p.id !== client.id) {
                                p.write('chat', {
                                    message: JSON.stringify({
                                        text: JSON.stringify({
                                            type: "health_sync",
                                            entityId: victim.uuid,
                                            health: victim.health
                                        })
                                    }),
                                    position: 3
                                });
                                p.write('chat', {
                                    message: JSON.stringify({
                                        text: JSON.stringify({
                                            type: "redoverlay",
                                            entityId: victim.uuid
                                        })
                                    }),
                                    position: 3
                                });
                            }
                            p.write('chat', {
                                message: JSON.stringify({
                                    text: JSON.stringify({
                                        type: "hurtsfx",
                                        x: victim.x,
                                        y: victim.y,
                                        z: victim.z
                                    })
                                }),
                                position: 3
                            });
                        });
                    }
                    return;
                } else {
                    try {
                        const parsed = JSON.parse(data.message);
                        if (parsed.type === 2) {
                            AddonContext.NotificationSystem.callNotification('modjson', {
                                client: client,
                                data: parsed.json
                            });
                            return;
                        } else {
                            processChat(client, data.message);
                        }
                    } catch (e) {
                        processChat(client, data.message);
                    }
                }
            } catch(e) {
                try {
                    const parsed = JSON.parse(data.message);
                    if (parsed.type === 2) {
                        AddonContext.NotificationSystem.callNotification('modjson', {
                            client: client,
                            data: parsed.json
                        });
                        return;
                    } else {
                        processChat(client, data.message);
                    }
                } catch (e) {
                    processChat(client, data.message);
                }
            }
        });

        client.on('arm_animation', () => {
            const worldPlayers = getPlayersInWorld(client.world);
            worldPlayers.forEach(p => {
                if (p.id !== client.id) {
                    p.write('animation', { entityId: playerUuidMap[client.uuid], animation: 0 });
                }
            });
        });

        client.on('end', () => {
            pluginManager.dispatchEvent('onQuit', client.server, client);
            
            // Remove from caches
            delete players[playerUuidMap[client.uuid]];
            delete playersByUsername[client.username];
            if (playersByWorld[client.world]) {
                const idx = playersByWorld[client.world].indexOf(client);
                if (idx > -1) playersByWorld[client.world].splice(idx, 1);
            }
            if (playersByServer[client.server]) {
                const idx = playersByServer[client.server].indexOf(client);
                if (idx > -1) playersByServer[client.server].splice(idx, 1);
            }
            
            const posKey = `${client.server}-${client.world}`;
            if (!worldPlayerPositions[client.uuid]) {
                worldPlayerPositions[client.uuid] = {};
            }
            worldPlayerPositions[client.uuid][posKey] = {
                x: client.x, y: client.y, z: client.z, yaw: client.yaw, pitch: client.pitch
            };

            const index = AddonContext.ServerApi.clients.indexOf(client);
            if (index > -1) AddonContext.ServerApi.clients.splice(index, 1);

            // Notify world players
            const worldPlayers = getPlayersInWorld(client.world);
            worldPlayers.forEach(p => {
                p.write('chat', {
                    message: JSON.stringify({
                        text: JSON.stringify({
                            type: 'playerdel',
                            uuid: client.uuid,
                            id: playerUuidMap[client.uuid]
                        })
                    }),
                    position: 3
                });
            });

            broadcast(`§e${client.username} left the server`, true, client.server);
        });

        client.on('error', (e) => log.error(`Client ${client.username}`, e.message));
    });

}

function gracefulShutdown(reason = "Server closed") {
    log.info('Server', 'Shutting down..');
    
    // Save all dirty worlds immediately (don't wait for debounce)
    for (const worldName of dirtyWorlds) {
        if (worldSaveTimers[worldName]) {
            clearTimeout(worldSaveTimers[worldName]);
            delete worldSaveTimers[worldName];
        }
        saveWorldDataNow(worldName);
    }
    dirtyWorlds.clear();
    
    saveJSON(OPS_FILE, ops);
    saveJSON(BANNED_FILE, banned);
    saveJSON(SUPERADMINS_FILE, superadmins);
    server.writeToAll('kick_disconnect', { reason: JSON.stringify({ text: reason, color: "red" }) });
    setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);

rl.on('line', (line) => {
    if (!line) return;
    const consoleUser = { username: 'BHS_ServerAdmin', isAdmin: true, isSuperAdmin: true, write: null, x: 0, y: 0, z: 0, world: allServers[DEFAULT_SERVER_ID].defaultWorld, server: DEFAULT_SERVER_ID }; 
    let msg = line;
    processChat(consoleUser, msg);
    rl.prompt(true);
});

log.info('Server', `Listening on port ${options.port}`);

if (require.main === module) {
    startServer();
}

module.exports = {
    createChunkData
}