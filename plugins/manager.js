const { BasePlugin } = require('../pluginManager');

module.exports = class PluginManagerPlugin extends BasePlugin {
    constructor() {
        super();
        this.description = 'Manage other plugins';
        this.author = 'Kai';
        this.version = '1.0.2';
    }
    
    onGameLoad(utils) {
        utils.log.info('PluginCommands', 'Plugin commands loaded');
        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('plugin', 'Manage other plugins'); }
                execute(sender, args) {
                    if (args.length === 0) {
                        utils.sendMessage(sender, `§eUsage: /plugin <about|enable|disable|list> [plugin]`);
                        return true;
                    }

                    const action = args[0].toLowerCase();
                    const pluginName = args[1];
                    if (!pluginName && action !== 'list') {
                        utils.sendMessage(sender, `§eUsage: /plugin <about|enable|disable|list> [plugin]`);
                        return true;
                    }
                    if ((action === 'enable' || action === 'disable') && !sender.isSuperAdmin) {
                        utils.sendMessage(sender, `SuperAdmin needed to ${action} plugins`, 'red');
                        return true;
                    }
                    switch(action) {
                        case 'enable':
                            if (utils.enablePlugin(`${pluginName}.js`)) {
                                utils.sendMessage(sender, `Enabled plugin ${pluginName.replaceAll('.js', '')}`, 'yellow');
                            } else {
                                utils.sendMessage(sender, `Failed to enable plugin ${pluginName.replaceAll('.js', '')}`, 'red');
                            }
                            break;

                        case 'disable':
                            if (utils.disablePlugin(`${pluginName}.js`)) {
                                utils.sendMessage(sender, `Disabled plugin ${pluginName.replaceAll('.js', '')}`, 'yellow');
                            } else {
                                utils.sendMessage(sender, `Failed to disable plugin ${pluginName.replaceAll('.js', '')}`, 'red');
                            }
                            break;
                        case 'about':
                            const plugin = utils.getPlugin(`${pluginName}.js`);
                            if (plugin) {
                                utils.sendMessage(sender, `${pluginName.replaceAll('.js', '')}: ${plugin.description || ''} (by ${plugin.author || 'Unknown'}, v${plugin.version || '1.0'})`);
                            } else {
                                utils.sendMessage(sender, `Plugin ${pluginName.replaceAll('.js', '')} not found`, 'red');
                            }
                            break;
                        case 'list':
                            const allPlugins = utils.getPlugins();
                            utils.sendMessage(sender, `Plugins: ${allPlugins.map(p => p.fileName || p.constructor.name).join(', ').replaceAll('.js', '')}`);
                            break;
                        default:
                            utils.sendMessage(sender, `§eUsage: /plugin <about|enable|disable|list> [plugin]`);
                    }
                }
            }()
        );
    }

    onLogin(client, utils) {
        utils.sendMessage(client, `This server uses plugins`);
    }
};