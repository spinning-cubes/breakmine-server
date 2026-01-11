const { BasePlugin } = require('../pluginManager');

module.exports = class FriendsPlugin extends BasePlugin {
    constructor() {
        super();
        this.description = 'Provides commands to manage friends';
        this.author = 'Kai';
        this.version = '1.0.0';
    }
    
    onGameLoad(utils) {
        utils.log.info('FriendsPlugin', 'Friends plugin loaded');
        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('add', 'Adds a friend'); }
                execute(sender, args) {
                    if (args.length === 0) {
                        utils.sendMessage(sender, `§eUsage: /add <username>`);
                        return true;
                    }

                    if (utils.addFriend(sender, args[0])) {
                        utils.sendMessage(sender, `Sent ${args[0]} a friend request`, 'green');
                        utils.log.info('Command', `${sender.username} sent a friend request to ${args[0]}`);
                        utils.sendMessage(utils.playersByUsername[args[0]], `${sender.username} sent you a friend request`, 'green');
                        utils.sendMessage(utils.playersByUsername[args[0]], `Type /accept ${sender.username} to accept`, 'white');
                    } else {
                        utils.sendMessage(sender, `Failed to send friend request to ${args[0]}`);
                        utils.log.info('Command', `Failed to send friend request to ${args[0]} from ${sender.username}`);
                    }
                }
            }()
        );

        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('accept', 'Accepts a friend request'); }
                execute(sender, args) {
                    if (args.length === 0) {
                        utils.sendMessage(sender, `§eUsage: /accept <username>`);
                        return true;
                    }

                    if (utils.acceptFriend(sender, args[0])) {
                        utils.sendMessage(sender, `Accepted friend request from ${args[0]}`, 'green');
                        utils.log.info('Command', `${sender.username} accepted a friend request from ${args[0]}`);
                        utils.sendMessage(utils.playersByUsername[args[0]], `${sender.username} accepted your friend request`, 'green');
                    } else {
                        utils.sendMessage(sender, `Failed to accept friend request from ${args[0]}`);
                        utils.log.info('Command', `Failed to accept friend request from ${args[0]} -> ${sender.username}`);
                    }
                }
            }()
        );

        let unCommands = [];
        unCommands.push(
            new class extends utils.Command {
                constructor() { super('group', 'Send a message to all friends'); }
                execute(sender, args) {
                    if (args.length === 0) {
                        utils.sendMessage(sender, `§eUsage: /group <message>`);
                        return true;
                    }

                    Object.keys(sender.friends).forEach(playerName => {
                        let player = utils.playersByUsername[playerName];
                        utils.sendMessage(player, `<${sender.username}> {friendgroup} ${args.slice(1).join(' ')}`);
                    });
                    utils.log.info('Chat', `<${sender.username}> {friendgroup} ${args.slice(1).join(' ')}`);
                }
            }()
        );

        utils.commands.push(
            new class extends utils.Command {
                constructor() { super('remove', 'Removes a friend'); }
                execute(sender, args) {
                    if (args.length === 0) {
                        utils.sendMessage(sender, `§eUsage: /remove <username>`);
                        return true;
                    }

                    if (utils.removeFriend(sender, args[0])) {
                        utils.sendMessage(sender, `Unfriended ${args[0]}`, 'green');
                        utils.log.info('Command', `${sender.username} removed friend ${args[0]}`);
                        utils.sendMessage(utils.playersByUsername[args[0]], `${sender.username} unfriended you`, 'red');
                    } else {
                        utils.sendMessage(sender, `Failed to remove friend ${args[0]}`);
                        utils.log.info('Command', `Failed to remove friend ${args[0]} -> ${sender.username}`);
                    }
                }
            }()
        );
    }

    onLogin(client, utils) {
        let pendingRequests = Object.values(client.friends)
            .filter(f => !f.accepted && f.requestedByUser !== client.username)
            .map(f => f.username);
        if (pendingRequests.length > 0) {
            if (pendingRequests.length === 1) {
                utils.sendMessage(client, `1 pending friend request from ${pendingRequests.join(', ')}`, 'yellow');
            } else {
                utils.sendMessage(client, `${pendingRequests.length} pending friend requests from ${pendingRequests.join(', ')}`, 'yellow');
            }
        }
    }
};