const { BasePlugin } = require('../pluginManager');

module.exports = class VanishPlugin extends BasePlugin {
    constructor() {
        super();
        this.description = 'Allows operators to vanish from other players';
        this.author = 'Kai';
        this.version = '1.0.0';
    }
    
    onGameLoad(utils) {
        utils.log.info('VanishPlugin', 'VanishPlugin loaded');
        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('vanish', 'Allows operators to vanish from other players'); }
                execute(sender, args) {
                    if (args.length === 0) {
                        utils.sendMessage(sender, `§eUsage: /vanish <on|off>`);
                        return true;
                    }
                    const action = args[0].toLowerCase();
                    if (action !== 'on' && action !== 'off') {
                        utils.sendMessage(sender, `§eUsage: /vanish <on|off>`);
                        return true;
                    }
                    if (action === 'on') {
                        utils.setPlayerVanish(sender, true);
                        utils.sendMessage(sender, `§aYou are now vanished`);
                    } else {
                        utils.setPlayerVanish(sender, false);
                        utils.sendMessage(sender, `§aYou are now visible`);
                    }
                    return true;
                }
            }()
        );
    }

    onPlayerMove(utils, client, data) {
        return client.isVanished;
    }

    onPlayerRotate(utils, client, data) {
        return client.isVanished;
    }
};