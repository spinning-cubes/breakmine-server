const { BasePlugin } = require('../pluginManager');

module.exports = class WelcomePlugin extends BasePlugin {
    constructor() {
        super();
        this.description = 'Provides commands to manage friends';
        this.author = 'Kai';
        this.version = '1.0.0';
    }
    
    onGameLoad(utils) {
        utils.log.info('WelcomePlugin', 'Welcome plugin loaded');
        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('welcome', 'Show the welcome message'); }
                execute(sender, args) {
                    this.showWelcomeMessage(utils, sender);
                }
            }()
        );
        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('servers', 'Shows the server list'); }
                execute(sender, args) {
                    sender.write('chat', {
                        message: JSON.stringify({
                            text: JSON.stringify({
                                type: 'world_menu',
                                worldList: [
                                    {
                                        name: 'Test Server 123',
                                        row1: 'r1',
                                        row2: 'r2',
                                    }
                                ]
                            })
                        }),
                        position: 3
                    });
                }
            }()
        );
    }

    showWelcomeMessage(utils, sender) {
        sender.write('chat', {
            message: JSON.stringify({
                text: JSON.stringify({
                    type: 'message',
                    row1: utils.options.greeting,
                    row2: utils.options.extra
                })
            }),
            position: 3
        });
    }

    onLogin(client, utils) {
        this.showWelcomeMessage(utils, client);
    }
};