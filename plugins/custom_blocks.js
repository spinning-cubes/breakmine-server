const { BasePlugin } = require('../pluginManager');
const fs = require('fs');
const path = require('path');
const log = require('../logger');

module.exports = class CustomBlockPlugin extends BasePlugin {
    constructor() {
        super();
        this.description = 'Implements the custom block API';
        this.author = 'Kai';
        this.version = '1.0.0';
        
        this.BLOCK_DIR = 'blocks';
        this.blocks = [];
    }
    
    onGameLoad(utils) {
        utils.log.info('CustomBlockPlugin', 'Custom block plugin loaded, see docs for more info');
        //
    }
    
    loadBlocks() {
        log.info('CustomBlockPlugin', `Loading blocks from ${this.BLOCK_DIR}/`);
        const pluginPromises = [];
    
        if (!fs.existsSync(this.BLOCK_DIR)) {
            fs.mkdirSync(this.BLOCK_DIR);
            log.info('CustomBlockPlugin', `Created ${this.BLOCK_DIR}/ directory.`);
            return;
        }
    
        const files = fs.readdirSync(this.BLOCK_DIR);
    
        for (const file of files) {
            if (file.endsWith('.js')) {
                const pluginPath = path.join(process.cwd(), this.BLOCK_DIR, file);
                try {
                    const PluginClass = require(pluginPath);
                    
                    if (typeof PluginClass === 'function' && PluginClass.prototype.constructor === PluginClass) {
                        const pluginInstance = new PluginClass();
                        this.blocks.push(pluginInstance);
                        log.info('CustomBlockPlugin', `Loaded block ${file}`);
                    } else {
                        log.error('CustomBlockPlugin', `Block ${file} did not export a constructor function.`);
                    }
                } catch (err) {
                    log.error('CustomBlockPlugin', `Failed to load block ${file}: ${err.message}`);
                    console.error(err);
                }
            }
        }
    }

    onLoad(utils) {
        this.loadBlocks();
    }

    onLogin(client, utils) {
        for (let index = 0; index < this.blocks.length; index++) {
            const block = this.blocks[index];
            client.write('chat', {
                message: JSON.stringify({
                    text: JSON.stringify({
                        type: 'register-block',
                        name: block.name ?? "Unknown Block",
                        tid: block.textureSlotId ?? 1,
                        hardness: block.hardness ?? 8,
                        id: block.id ?? 200
                    })
                }),
                position: 3
            });
        }
    }
};