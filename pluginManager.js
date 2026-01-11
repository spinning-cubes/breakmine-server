const fs = require('fs');
const path = require('path');
const log = require('./logger');

const PLUGIN_DIR = 'plugins';
const plugins = [];
const pluginsByServer = {}; // Map of serverId => plugin instances
let serverInstance = null;
let utils = {};
function loadPlugins() {
    log.info('PluginManager', `Loading plugins from ${PLUGIN_DIR}/`);
    const pluginPromises = [];

    if (!fs.existsSync(PLUGIN_DIR)) {
        fs.mkdirSync(PLUGIN_DIR);
        log.info('PluginManager', `Created ${PLUGIN_DIR}/ directory.`);
        return;
    }

    const files = fs.readdirSync(PLUGIN_DIR);

    for (const file of files) {
        if (file.endsWith('.js')) {
            const pluginPath = path.join(process.cwd(), PLUGIN_DIR, file);
            try {
                const PluginClass = require(pluginPath);
                
                if (typeof PluginClass === 'function' && PluginClass.prototype.constructor === PluginClass) {
                    const pluginInstance = new PluginClass(serverInstance, utils);
                    pluginInstance.fileName = file;
                    if (typeof pluginInstance.onLoad === 'function') {
                        pluginInstance.onLoad();
                        plugins.push(pluginInstance);
                        log.info('PluginManager', `Loaded plugin ${file}`);
                    } else {
                         log.error('PluginManager', `Plugin ${file} is missing an 'onLoad' method.`);
                    }

                } else {
                    log.error('PluginManager', `Plugin ${file} did not export a constructor function.`);
                }
            } catch (err) {
                log.error('PluginManager', `Failed to load plugin ${file}: ${err.message}`);
                console.error(err);
            }
        }
    }
}

/**
 * Dispatches an event to all loaded plugins, or to plugins for a specific server.
 * @param {string} eventName - The name of the event.
 * @param {string|null} serverId - Optional server ID to dispatch to server-specific plugins only.
 * @param {any[]} args - Arguments to pass to the plugin event handler.
 */
function dispatchEvent(eventName, ...args) {
    let serverId = null;
    let pluginsToDispatch = plugins;
    
    // Check if first arg is a serverId string (server-specific dispatch)
    if (args.length > 0 && typeof args[0] === 'string' && pluginsByServer[args[0]]) {
        serverId = args.shift();
        pluginsToDispatch = pluginsByServer[serverId] || [];
    }
    
    for (const plugin of pluginsToDispatch) {
        // Only dispatch if plugin is enabled
        if (!plugin.enabled) continue;
        
        if (typeof plugin[eventName] === 'function') {
            try {
                const result = plugin[eventName](...args);
                if (result === true) {
                    return true;
                }
            } catch (err) {
                log.error('PluginManager', `Error in plugin ${plugin.fileName} event ${eventName}: ${err.message}`);
                console.error(err);
            }
        }
    }
    return false;
}

/**
 * Initializes the plugin manager with the server instance and utilities.
 * @param {object} server - The minecraft-protocol server instance.
 * @param {object} serverUtils - An object containing server utility functions (broadcast, sendMessage, etc.).
 */
function init(server, serverUtils) {
    serverInstance = server;
    utils = serverUtils;
    loadPlugins();
}

/**
 * Base Plugin Class that all plugins should extend.
 */
class BasePlugin {
    constructor(server, utils) {
        this.server = server;
        this.utils = utils;
        this.log = log;
        // plugins start enabled by default
        this.enabled = true;
    }
    
    onLoad() {}
    // Called when the plugin is enabled (either at load time or via enable)
    onEnable() {}
    // Called when the plugin is disabled
    onDisable() {}
}

/**
 * Enable a plugin by file name (e.g., 'friends.js') or constructor name.
 * If the plugin isn't loaded but the file exists in the plugins dir, it will be loaded.
 * Returns true on success, false on failure or if already enabled.
 */
function enable(name) {
    // find already-loaded plugin by fileName or constructor name
    const plugin = plugins.find(p => p.fileName === name || p.constructor.name === name);
    if (plugin) {
        if (plugin.enabled) {
            log.info('PluginManager', `Plugin ${name} is already enabled.`);
            return false;
        }
        try {
            plugin.enabled = true;
            if (typeof plugin.onEnable === 'function') {
                plugin.onEnable();
            }
            log.info('PluginManager', `Enabled plugin ${plugin.fileName || plugin.constructor.name}`);
            return true;
        } catch (err) {
            log.error('PluginManager', `Failed to enable plugin ${name}: ${err.message}`);
            console.error(err);
            return false;
        }
    }

    // Not loaded yet — try to load from disk
    try {
        let fileName = name;
        if (!fileName.endsWith('.js')) fileName = `${fileName}.js`;
        const pluginPath = path.join(process.cwd(), PLUGIN_DIR, fileName);
        if (!fs.existsSync(pluginPath)) {
            log.error('PluginManager', `Plugin file ${fileName} not found in ${PLUGIN_DIR}/`);
            return false;
        }

        // clear from require cache to allow reloading
        try {
            const resolved = require.resolve(pluginPath);
            if (require.cache[resolved]) delete require.cache[resolved];
        } catch (e) {
            // ignore
        }

        const PluginClass = require(pluginPath);
        if (typeof PluginClass === 'function' && PluginClass.prototype.constructor === PluginClass) {
            const pluginInstance = new PluginClass(serverInstance, utils);
            pluginInstance.fileName = fileName;
            // call lifecycle methods similar to loadPlugins
            if (typeof pluginInstance.onLoad === 'function') pluginInstance.onLoad();
            pluginInstance.enabled = true;
            if (typeof pluginInstance.onEnable === 'function') pluginInstance.onEnable();
            plugins.push(pluginInstance);
            log.info('PluginManager', `Loaded and enabled plugin ${fileName}`);
            return true;
        } else {
            log.error('PluginManager', `Plugin ${fileName} did not export a constructor function.`);
            return false;
        }
    } catch (err) {
        log.error('PluginManager', `Failed to load/enable plugin ${name}: ${err.message}`);
        console.error(err);
        return false;
    }
}

/**
 * Disable a plugin by file name or constructor name. Calls onDisable and marks it disabled.
 * Returns true on success, false on failure or if already disabled.
 */
function disable(name) {
    const plugin = plugins.find(p => p.fileName === name || p.constructor.name === name);
    if (!plugin) {
        log.error('PluginManager', `Plugin ${name} not found.`);
        return false;
    }
    if (!plugin.enabled) {
        log.info('PluginManager', `Plugin ${name} is already disabled.`);
        return false;
    }
    try {
        plugin.enabled = false;
        if (typeof plugin.onDisable === 'function') plugin.onDisable();
        log.info('PluginManager', `Disabled plugin ${plugin.fileName || plugin.constructor.name}`);
        return true;
    } catch (err) {
        log.error('PluginManager', `Failed to disable plugin ${name}: ${err.message}`);
        console.error(err);
        return false;
    }
}

function getPlugin(name) {
    if (!name) return undefined;
    return plugins.find(p => p.fileName === name || p.constructor.name === name);
}

function getPlugins() {
    return plugins;
}

/**
 * Get plugins for a specific server.
 * @param {string} serverId - The server ID.
 * @returns {array} Array of plugins for that server.
 */
function getPluginsForServer(serverId) {
    return pluginsByServer[serverId] || [];
}

/**
 * Initialize plugins for a specific server with a list of plugin names.
 * @param {string} serverId - The server ID.
 * @param {array} pluginNames - Array of plugin file names to load for this server.
 */
function initializeServerPlugins(serverId, pluginNames = []) {
    log.info('PluginLoader', `Loading plugins for ${serverId}`);
    if (!pluginNames || pluginNames.length === 0) {
        pluginsByServer[serverId] = [];
        log.info(`PluginLoader@${serverId}`, `Failed to load plugins! No plugins provided.`);
        return;
    }
    
    const serverPlugins = [];
    for (const pluginName of pluginNames) {
        const plugin = getPlugin(pluginName);
        if (plugin) {
            // Create a new instance for this server (to allow independent state per server)
            try {
                let fileName = pluginName;
                if (!fileName.endsWith('.js')) fileName = `${fileName}.js`;
                const pluginPath = path.join(process.cwd(), PLUGIN_DIR, fileName);
                
                // Clear from require cache to allow fresh instances
                try {
                    const resolved = require.resolve(pluginPath);
                    if (require.cache[resolved]) delete require.cache[resolved];
                } catch (e) {
                    // ignore
                }
                
                const PluginClass = require(pluginPath);
                if (typeof PluginClass === 'function' && PluginClass.prototype.constructor === PluginClass) {
                    const pluginInstance = new PluginClass(serverInstance, utils);
                    pluginInstance.fileName = fileName;
                    if (typeof pluginInstance.onLoad === 'function') pluginInstance.onLoad();
                    pluginInstance.enabled = true;
                    if (typeof pluginInstance.onEnable === 'function') pluginInstance.onEnable();
                    serverPlugins.push(pluginInstance);
                    log.info('PluginManager', `Loaded server plugin ${fileName} for server ${serverId}`);
                }
            } catch (err) {
                log.error('PluginManager', `Failed to load server plugin ${pluginName} for server ${serverId}: ${err.message}`);
                log.error('PluginManager', err.stack);
            }
        }
    }
    
    pluginsByServer[serverId] = serverPlugins;
}

module.exports = {
    init,
    dispatchEvent,
    enable: enable,
    disable: disable,
    getPlugin: getPlugin,
    BasePlugin,
    getPlugins: () => plugins,
    getPluginsForServer: getPluginsForServer,
    initializeServerPlugins: initializeServerPlugins
};
