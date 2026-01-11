const Chunk = require('prismarine-chunk')('1.8');
const Vec3 = require('vec3');

module.exports = {
    name: 'flat',
    createChunkData: function(chunkX, chunkZ, worldName, worldData) {
        const chunk = new Chunk();
        const BLOCK_BEDROCK = 7;
        const BLOCK_DIRT = 3;
        const BLOCK_GRASS = 2;
        const worldBlockChanges = (worldData && worldData.blockChanges) || {};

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
        return chunk;
    }
};