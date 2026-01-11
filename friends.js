const { BasePlugin } = require('../pluginManager');

module.exports = class FriendsPlugin extends BasePlugin {
    
    onLoad() {
        this.log.info('FriendsPlugin', 'Friends plugin loaded');
    }

    onCommand(client, command, args) {
        if (command === 'friend') {
            if (args.length === 0) {
                this.utils.sendMessage(client, `§eUsage: /friend <username>`);
                return true;
            }
            
            this.log.info('Command', `${client.username} added ${args[0]} as a friend`);
            
            return true;
        }
        
        return false;
    }
};