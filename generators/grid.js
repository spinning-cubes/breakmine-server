const Chunk = require('prismarine-chunk')('1.8');
const Vec3 = require('vec3');

module.exports = {
    name: 'grid',
    createChunkData: function(chunkX, chunkZ, worldName, worldData) {
        const chunk = new Chunk();
        const BLOCK_BEDROCK = 7;
        const BLOCK_WHITE_WOOL = 32;
        const BLOCK_LIGHT_GREY_WOOL = 33;
        const BLOCK_RED_OUTLINE = 21;
        const BLOCK_ORANGE_OUTLINE = 22;
        const worldBlockChanges = (worldData && worldData.blockChanges) || {};
        const plots = (worldData && worldData.plots) || {};

        // Determine chunk-wide wool color based on chunk coordinates
        const chunkWool = (((chunkX + chunkZ) & 1) === 0) ? BLOCK_WHITE_WOOL : BLOCK_LIGHT_GREY_WOOL;

        // Determine if this chunk is claimed
        let isClaimed = false;
        let outlineBlock = null;
        // Plot key is chunk coords (px,pz)
        const plotKey = `${chunkX},${chunkZ}`;
        if (plots[plotKey]) {
            isClaimed = true;
            outlineBlock = (chunkWool === BLOCK_WHITE_WOOL) ? BLOCK_ORANGE_OUTLINE : BLOCK_RED_OUTLINE;
        }

        for (let x = 0; x < 16; x++) {
            for (let z = 0; z < 16; z++) {
                chunk.setBlockType(new Vec3(x, 0, z), BLOCK_BEDROCK);
                chunk.setBlockType(new Vec3(x, 3, z), chunkWool);
                chunk.setBlockType(new Vec3(x, 2, z), chunkWool);
                chunk.setBlockType(new Vec3(x, 1, z), chunkWool);

                // Outline logic: if claimed, set outline blocks on the edge
                if (isClaimed && outlineBlock) {
                    if (x === 0 || x === 15 || z === 0 || z === 15) {
                        chunk.setBlockType(new Vec3(x, 3, z), outlineBlock);
                    } else {
                        chunk.setBlockType(new Vec3(x, 3, z), chunkWool); // air above non-edge
                    }
                } else {
                    chunk.setBlockType(new Vec3(x, 3, z), chunkWool); // air if not claimed
                }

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
        return chunk;
    }
};