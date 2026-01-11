const Vec3 = require('vec3');
const log = require('./logger');
const path = require('path'); 
const fs = require('fs');

// Cache generators at module level to prevent re-reading disk on every chunk generation
let cachedGenerators = null;
const GEN_DIR = path.join(__dirname, 'generators');

// Block IDs (Constants for readability and maintenance)
const BLOCK_DIRT = 3;
const BLOCK_GRASS = 2;

function loadGenerators() {
    // Return cached version if available
    if (cachedGenerators) return cachedGenerators;

    let generators = {};
    
    try {
        if (!fs.existsSync(GEN_DIR)) fs.mkdirSync(GEN_DIR, { recursive: true });
        
        const files = fs.readdirSync(GEN_DIR);
        
        for (const f of files) {
            if (!f.endsWith('.js')) continue;
            
            try {
                const fullPath = path.join(GEN_DIR, f);
                // clear cache if you need hot-reloading, otherwise standard require is fine
                const g = require(fullPath);
                
                const name = (g && g.name) ? g.name.toLowerCase() : path.basename(f, '.js').toLowerCase();
                
                if (g && typeof g.createChunkData === 'function') {
                    generators[name] = g;
                    log.info('GeneratorUtils', `Loaded generator: ${name}`);
                } else {
                    log.warn('GeneratorUtils', `Skipping ${f}: no createChunkData function`);
                }
            } catch (e) {
                log.error('GeneratorUtils', `Failed to load ${f}: ${e.message}`);
            }
        }
    } catch (e) {
        log.error('GeneratorUtils', `Error reading generators directory: ${e.message}`);
    }

    cachedGenerators = generators;
    return generators;
}

function generateChunk(Chunk, worldName, chunkX, chunkZ, worldData) {
    const generators = loadGenerators();
    const generatorName = worldData.generator;

    // Try using the specific generator
    if (generatorName && generators[generatorName]) {
        try {
            return generators[generatorName].createChunkData(chunkX, chunkZ, worldName, worldData);
        } catch (e) {
            log.error('GeneratorUtils', `Generator '${generatorName}' failed: ${e.stack}`);
        }
    }

    log.warn('GeneratorUtils', `Using FALLBACK GENERATOR for ${chunkX},${chunkZ}`);
    
    // Minimal fallback generation
    const chunk = new Chunk();
    
    // Optimization: Reuse a single Vec3 instance to reduce Garbage Collection pressure
    // Creating 16*16*60 (15,360) new objects per chunk is slow.
    const cursor = new Vec3(0, 0, 0);

    for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
            // Fill dirt
            for (let y = 0; y < 60; y++) {
                cursor.set(x, y, z);
                chunk.setBlockType(cursor, BLOCK_DIRT);
            }
            // Top with grass
            cursor.set(x, 60, z);
            chunk.setBlockType(cursor, BLOCK_GRASS);
        }
    }
    return chunk;
}

function createChunkData(Chunk, cx, cz, worldName, worldData) {
    // If the chunk exists in memory/cache, deserialize it
    // Note: If worldData[cx][cz] is already a Chunk object, you can skip fromJson
    if (worldData && worldData[cx] && worldData[cx][cz]) {
        return Chunk.fromJson(worldData[cx][cz]).toJson();
    } 

    // Otherwise generate new chunk
    const chunk = generateChunk(Chunk, worldName, cx, cz, worldData);
    return chunk.toJson(); 
}

// Optional: specific function to force reload generators (useful for commands)
function reloadGenerators() {
    cachedGenerators = null;
    return loadGenerators();
}

module.exports = {
    createChunkData,
    generateChunk,
    reloadGenerators
};