const { BasePlugin } = require('../pluginManager');

module.exports = class PlotPlugin extends BasePlugin {
    constructor(server, utils) {
        super(server, utils);
        this.description = 'Adds plot management';
        this.author = 'Kai';
        this.version = '1.0.0';
        this.PLOT_SIZE = 16; // size in blocks
        this.SEARCH_RADIUS = 8; // how many plots to search in each direction for /plot auto
    }

    onGameLoad(utils) {
        this.utils = utils;
        utils.log.info('PlotPlugin', 'PlotPlugin loaded');

        // Helper function to send plot outline as block changes
        const sendPlotOutline = (plotX, plotZ, worldName, outlineBlockId) => {
            // Only send outlines for worlds using the grid generator
            const world = utils.getWorldData(worldName);
            if (!world || world.generator !== 'grid') {
                return;
            }

            const minX = plotX * 16;
            const minZ = plotZ * 16;
            const outlineY = 3;

            // Determine the correct outline color based on chunk wool color (matching grid generator)
            const chunkWool = (((plotX + plotZ) & 1) === 0) ? 32 : 33; // white or light grey
            const outlineBlock = (chunkWool === 32) ? 22 : 21; // orange for white, red for light grey

            // Send edge block changes
            for (let i = 0; i < 16; i++) {
                // Front edge (z = minZ, x varies)
                utils.broadcastToWorld(worldName, {
                    location: { x: minX + i, y: outlineY, z: minZ },
                    type: (outlineBlock << 4) | 0
                }, 'block_change');
                
                // Back edge (z = minZ + 15, x varies)
                utils.broadcastToWorld(worldName, {
                    location: { x: minX + i, y: outlineY, z: minZ + 15 },
                    type: (outlineBlock << 4) | 0
                }, 'block_change');
                
                // Left edge (x = minX, z varies)
                utils.broadcastToWorld(worldName, {
                    location: { x: minX, y: outlineY, z: minZ + i },
                    type: (outlineBlock << 4) | 0
                }, 'block_change');
                
                // Right edge (x = minX + 15, z varies)
                utils.broadcastToWorld(worldName, {
                    location: { x: minX + 15, y: outlineY, z: minZ + i },
                    type: (outlineBlock << 4) | 0
                }, 'block_change');
            }
        };

        // Helper function to clear plot outline (revert to wool)
        const clearPlotOutline = (plotX, plotZ, worldName, woolBlockId) => {
            // Only clear outlines for worlds using the grid generator
            const world = utils.getWorldData(worldName);
            if (!world || world.generator !== 'grid') {
                return;
            }

            const minX = plotX * 16;
            const minZ = plotZ * 16;
            const outlineY = 3;

            // Determine the correct wool color based on chunk coordinates (matching grid generator)
            const chunkWool = (((plotX + plotZ) & 1) === 0) ? 32 : 33; // white or light grey

            // Send edge block changes back to wool
            for (let i = 0; i < 16; i++) {
                // Front edge
                utils.broadcastToWorld(worldName, {
                    location: { x: minX + i, y: outlineY, z: minZ },
                    type: (chunkWool << 4) | 0
                }, 'block_change');
                
                // Back edge
                utils.broadcastToWorld(worldName, {
                    location: { x: minX + i, y: outlineY, z: minZ + 15 },
                    type: (chunkWool << 4) | 0
                }, 'block_change');
                
                // Left edge
                utils.broadcastToWorld(worldName, {
                    location: { x: minX, y: outlineY, z: minZ + i },
                    type: (chunkWool << 4) | 0
                }, 'block_change');
                
                // Right edge
                utils.broadcastToWorld(worldName, {
                    location: { x: minX + 15, y: outlineY, z: minZ + i },
                    type: (chunkWool << 4) | 0
                }, 'block_change');
            }
        };

        const doExecute = (sender, args) => {
            if (!sender || !sender.write) {
                utils.sendMessage(sender, 'This command must be run as a player');
                return true;
            }

            // Helper function to check if player can edit a plot
            const canEditPlot = (player, plot) => {
                if (!plot) return false;
                // Super admins can edit any plot
                if (player.isSuperAdmin) return true;
                // Owner and members can edit
                return plot.owner === player.username || (plot.members && plot.members.includes(player.username));
            };

            // Helper function to check if player owns a plot
            const ownsPlot = (player, plot) => {
                if (!plot) return false;
                // Super admins can own any plot for management purposes
                if (player.isSuperAdmin) return true;
                return plot.owner === player.username;
            };

            const sub = (args[0] || '').toLowerCase();
            const world = utils.getWorldData(sender.world);
            if (!world.plots) world.plots = {};
            // ensure world knows its plotSize to keep server and plugin consistent
            if (!world.plotSize || !Number.isFinite(world.plotSize) || world.plotSize <= 0) {
                world.plotSize = this.PLOT_SIZE;
                utils.saveWorldData(sender.world);
            }

            const toPlotCoords = (x, z) => {
                const size = world.plotSize || this.PLOT_SIZE;
                const px = Math.floor(x / size);
                const pz = Math.floor(z / size);
                return { px, pz };
            };

            const plotKey = (px, pz) => `${px},${pz}`;

            const current = toPlotCoords(sender.x, sender.z);
            if (sub === 'auto' || sub === 'a') {
                // spiral/expanding square search for nearest free plot
                for (let r = 0; r <= this.SEARCH_RADIUS; r++) {
                    for (let dx = -r; dx <= r; dx++) {
                        for (let dz = -r; dz <= r; dz++) {
                            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                            const px = current.px + dx;
                            const pz = current.pz + dz;
                            const k = plotKey(px, pz);
                            if (!world.plots[k]) {
                                world.plots[k] = { owner: sender.username, members: [], created: Date.now() };
                                utils.saveWorldData(sender.world);
                                // Send outline as block changes to all players in world
                                sendPlotOutline(px, pz, sender.world);
                                utils.sendMessage(sender, `§aClaimed plot ${px},${pz}`);
                                return true;
                            }
                        }
                    }
                }
                utils.sendMessage(sender, '§cNo available plots found nearby');
                return true;
            }

            if (sub === 'claim' || sub === 'c') {
                const k = plotKey(current.px, current.pz);
                if (world.plots[k]) {
                    utils.sendMessage(sender, '§cPlot is already claimed');
                    return true;
                }
                world.plots[k] = { owner: sender.username, members: [], created: Date.now() };
                utils.saveWorldData(sender.world);
                // Send outline as block changes to all players in world
                sendPlotOutline(current.px, current.pz, sender.world);
                utils.sendMessage(sender, `§aClaimed plot ${current.px},${current.pz}`);
                return true;
            }

            if (sub === 'delete' || sub === 'del') {
                const k = plotKey(current.px, current.pz);
                const plot = world.plots[k];
                if (!plot) { utils.sendMessage(sender, '§cUnclaimed plot'); return true; }
                if (!ownsPlot(sender, plot)) {
                    utils.sendMessage(sender, '§cYou do not own this plot');
                    return true;
                }
                // Delete the plot entry entirely (remove owner and members)
                delete world.plots[k];
                utils.saveWorldData(sender.world);
                // Send outline as block changes back to wool for all players in world
                clearPlotOutline(current.px, current.pz, sender.world);
                utils.sendMessage(sender, `§ePlot ${k} has been deleted`);
                return true;
            }

            if (sub === 'info' || sub === 'i') {
                const k = plotKey(current.px, current.pz);
                const plot = world.plots[k];
                if (!plot) { utils.sendMessage(sender, '§ePlot is unclaimed'); return true; }
                const name = plot.name ? `"§6${plot.name}§e" ` : '';
                utils.sendMessage(sender, `§ePlot ${k} ${name}- Owner: §a${plot.owner || 'none'} §eMembers: §a${(plot.members || []).join(', ') || 'none'}`);
                return true;
            }

            // manage plot members: add or remove
            if (sub === 'add' || sub === 'a' || sub === 'member' && (args[0] || '').toLowerCase() === 'add') {
                const playerToAdd = args[1];
                if (!playerToAdd) { utils.sendMessage(sender, '§cUsage: /plot add <player>'); return true; }
                const k = plotKey(current.px, current.pz);
                const plot = world.plots[k];
                if (!plot) { utils.sendMessage(sender, '§cUnclaimed plot'); return true; }
                if (!ownsPlot(sender, plot)) {
                    utils.sendMessage(sender, '§cYou do not own this plot');
                    return true;
                }
                plot.members = plot.members || [];
                if (plot.members.includes(playerToAdd)) { utils.sendMessage(sender, '§ePlayer is already a member'); return true; }
                plot.members.push(playerToAdd);
                utils.saveWorldData(sender.world);
                utils.sendMessage(sender, `§aAdded ${playerToAdd} to plot ${k}`);
                return true;
            }

            if (sub === 'remove' || sub === 'r' || sub === 'member' && (args[0] || '').toLowerCase() === 'remove') {
                const playerToRemove = args[1];
                if (!playerToRemove) { utils.sendMessage(sender, '§cUsage: /plot remove <player>'); return true; }
                const k = plotKey(current.px, current.pz);
                const plot = world.plots[k];
                if (!plot) { utils.sendMessage(sender, '§cUnclaimed plot'); return true; }
                if (!ownsPlot(sender, plot)) {
                    utils.sendMessage(sender, '§cYou do not own this plot');
                    return true;
                }
                plot.members = plot.members || [];
                const idx = plot.members.indexOf(playerToRemove);
                if (idx === -1) { utils.sendMessage(sender, '§ePlayer is not a member'); return true; }
                plot.members.splice(idx, 1);
                utils.saveWorldData(sender.world);
                utils.sendMessage(sender, `§aRemoved ${playerToRemove} from plot ${k}`);
                return true;
            }

            if (sub === 'name' || sub === 'n') {
                const newName = args.slice(1).join(' ');
                if (!newName) { utils.sendMessage(sender, '§cUsage: /plot name <name>'); return true; }
                if (newName.length > 30) { utils.sendMessage(sender, '§cPlot name too long (max 30 chars)'); return true; }
                const k = plotKey(current.px, current.pz);
                const plot = world.plots[k];
                if (!plot) { utils.sendMessage(sender, '§cUnclaimed plot'); return true; }
                if (!ownsPlot(sender, plot)) {
                    utils.sendMessage(sender, '§cYou do not own this plot');
                    return true;
                }
                plot.name = newName;
                utils.saveWorldData(sender.world);
                utils.sendMessage(sender, `§aPlot ${k} renamed to §6${newName}§a`);
                return true;
            }

            if (sub === 'list' || sub === 'l') {
                const mine = [];
                for (const [k, p] of Object.entries(world.plots || {})) {
                    if (p.owner === sender.username) mine.push(k);
                }
                if (mine.length === 0) utils.sendMessage(sender, '§eYou do not own any plots in this world');
                else utils.sendMessage(sender, `§eOwned plots: §a${mine.join(', ')}`);
                return true;
            }

            // fallback help
            utils.sendMessage(sender, '§ePlot commands: auto, claim, delete, info, name, add, remove, list');
            return true;
        };

        // register both /plot and /p
        utils.commands.push(new (class extends utils.Command { constructor(){ super('plot','Manage plots'); } execute(s,a){ return doExecute(s,a); } })());
        utils.commands.push(new (class extends utils.Command { constructor(){ super('p','Plot shortcuts'); } execute(s,a){ return doExecute(s,a); } })());
    }
};