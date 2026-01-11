
const GRAVEL = 13;
// Plant Block IDs
const YELLOW_FLOWER = 37;
const RED_FLOWER = 38;
const BROWN_MUSHROOM = 39;
const RED_MUSHROOM = 40;

const Chunk = require('prismarine-chunk')('1.8');
const Vec3 = require('vec3');

// --- START: Seedable Random Number Generator (Required for deterministic generation) ---
class Random {
    constructor(seed) {
        this.seed = (typeof seed === 'string' ? this._hashString(seed) : seed) & 0xFFFFFFFF;
        if (this.seed === 0) this.seed = 1; 
    }
    
    _hashString(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = (hash * 31 + str.charCodeAt(i)) & 0xFFFFFFFF;
        }
        return hash;
    }

    _next() {
        this.seed = (this.seed * 1664525 + 1013904223) & 0xFFFFFFFF;
        return this.seed;
    }

    nextInt(max) {
        if (max === undefined) return this._next() >>> 0;
        return Math.floor((this._next() >>> 0) / 0x100000000 * max);
    }

    nextFloat() {
        return (this._next() >>> 0) / 0x100000000;
    }

    nextLong() {
        return (this._next() << 32) + this._next();
    }
}
// --- END: Random Number Generator ---

// --- START: Perlin Noise Implementation ---
function makePermutation() {
    const p = new Array(256).fill(0).map((_, i) => i);
    for (let i = p.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = p[i];
        p[i] = p[j];
        p[j] = tmp;
    }
    return p.concat(p);
}

const PERM = makePermutation();

function fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
    return a + t * (b - a);
}

function grad(hash, x, y) {
    const h = hash & 7;
    const u = h < 4 ? x : y;
    const v = h < 4 ? y : x;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

function perlin2(x, y) {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);

    const aa = PERM[PERM[X] + Y];
    const ab = PERM[PERM[X] + Y + 1];
    const ba = PERM[PERM[X + 1] + Y];
    const bb = PERM[PERM[X + 1] + Y + 1];

    const x1 = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
    const x2 = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u); 
    return lerp(x1, x2, v);
}

function octaveNoise(x, y, octaves, persistence, scale) {
    let total = 0;
    let frequency = scale;
    let amplitude = 1;
    let maxValue = 0;
    for (let i = 0; i < octaves; i++) {
        total += perlin2(x * frequency, y * frequency) * amplitude;
        maxValue += amplitude;
        amplitude *= persistence;
        frequency *= 2;
    }
    return total / maxValue;
}
// --- END: Perlin Noise Implementation ---


// Block IDs 
const STONE = 1;
const GRASS = 2; 
const DIRT = 3;  
const BEDROCK = 7; 
const WATER = 9;
const LAVA = 11;
const SAND = 12;
const AIR = 0;
const LOG = 17;
const LEAVES = 18;
const IRON_ORE = 94;
const GOLD_ORE = 95;
const DIAMOND_ORE = 96;

// --- BIOME CONSTANTS ---
const BIOME_PLAINS = 1;
const BIOME_DESERT = 2;
const BIOME_FOREST = 3;

// Biome surface block types (use numeric IDs so they're safe regardless of declaration order)
const BIOME_DATA = {
    // reduced surface plantChance; mushrooms reserved for caves only
    [BIOME_PLAINS]: { name: 'plains', surface: 2, subsurface: 3, plantChance: 0.05, treeChance: 0.01, sandChance: 0.08, gravelChance: 0.06, biomeId: 1 },
    [BIOME_DESERT]: { name: 'desert', surface: 12, subsurface: 12, plantChance: 0.005, treeChance: 0.0, sandChance: 0.9, gravelChance: 0.03, biomeId: 2 },
    [BIOME_FOREST]: { name: 'forest', surface: 2, subsurface: 3, plantChance: 0.08, treeChance: 0.10, sandChance: 0.03, gravelChance: 0.03, biomeId: 4 },
};

// Biome noise function
function getBiomeAt(x, z, baseSeed) {
    // Use a low-frequency noise to assign biomes
    const biomeNoise = octaveNoise(x * 0.002, z * 0.002, 2, 0.5, 1.0 + (baseSeed % 1000) * 0.0001);
    if (biomeNoise < -0.25) return BIOME_DESERT;
    if (biomeNoise > 0.25) return BIOME_FOREST;
    return BIOME_PLAINS;
}


// World Constants
const CHUNK_SIZE_XZ = 16;
const CHUNK_HEIGHT = 256;
const SEA_LEVEL = 64; 

// Noise Parameters 
const NOISE_SCALE = 0.005; 
const OCTAVES = 4;
const PERSISTENCE = 0.5;
const AMPLITUDE = 50; 

// Cave Generation Constants
const CAVE_CHUNK_RANGE = 8; 

// Tree Generation Constant
const TREE_CHANCE = 1; // Significantly reduced to 1% per column

// --- START: Cave Generation ---

function generateCaveAtBlock(chunk, random, originChunkX, originChunkZ, absoluteX, absoluteY, absoluteZ, amplitude, rotation1, rotation2, progress, distance, strength) {
    const centerX = originChunkX * 16 + 8;
    const centerZ = originChunkZ * 16 + 8;

    let motion2 = 0;
    let motion1 = 0;
    
    let caveRandom = new Random(random.nextLong());
    
    if (distance <= 0) {
        let range = CAVE_CHUNK_RANGE * 16 - 16;
        distance = range - caveRandom.nextInt(Math.floor(range / 4));
    }

    let isBeginning = false;
    if (progress === -1) {
        progress = Math.floor(distance / 2);
        isBeginning = true;
    }

    let maxProgress = caveRandom.nextInt(Math.floor(distance / 2)) + Math.floor(distance / 4);
    let isStrong = caveRandom.nextInt(6) === 0;

    for (; progress < distance; progress++) {
        let value = 1.5 + (Math.sin((progress * Math.PI) / distance) * amplitude);
        let valueWithStrength = value * strength;

        let cos = Math.cos(rotation2);
        let sin = Math.sin(rotation2);

        absoluteX += Math.cos(rotation1) * cos;
        absoluteY += sin;
        absoluteZ += Math.sin(rotation1) * cos;

        if (isStrong) {
            rotation2 *= 0.92;
        } else {
            rotation2 *= 0.7;
        }

        rotation2 += motion1 * 0.1;
        rotation1 += motion2 * 0.1;

        motion1 *= 0.9;
        motion2 *= 0.75;

        motion1 += (caveRandom.nextFloat() - caveRandom.nextFloat()) * caveRandom.nextFloat() * 2.0;
        motion2 += (caveRandom.nextFloat() - caveRandom.nextFloat()) * caveRandom.nextFloat() * 4;

        if (!isBeginning && progress === maxProgress && amplitude > 1.0) {
            generateCaveAtBlock(chunk, random, originChunkX, originChunkZ, absoluteX, absoluteY, absoluteZ, caveRandom.nextFloat() * 0.5 + 0.5, rotation1 - 1.570796, rotation2 / 3, progress, distance, 1.0);
            generateCaveAtBlock(chunk, random, originChunkX, originChunkZ, absoluteX, absoluteY, absoluteZ, caveRandom.nextFloat() * 0.5 + 0.5, rotation1 + 1.570796, rotation2 / 3, progress, distance, 1.0);
            return;
        }

        if (!isBeginning && caveRandom.nextInt(4) === 0) {
            continue;
        }

        let distanceToCenterX = absoluteX - centerX;
        let distanceToCenterZ = absoluteZ - centerZ;

        let progressInvert = distance - progress;
        let shiftedAmplitude = amplitude + 2.0 + 16;

        if ((distanceToCenterX * distanceToCenterX + distanceToCenterZ * distanceToCenterZ) - progressInvert * progressInvert > shiftedAmplitude * shiftedAmplitude) {
            return;
        }

        let xMin = Math.floor(absoluteX - value) - originChunkX * 16 - 1;
        let xMax = (Math.floor(absoluteX + value) - originChunkX * 16) + 1;
        let yMin = Math.floor(absoluteY - valueWithStrength) - 1;
        let yMax = Math.floor(absoluteY + valueWithStrength) + 1;
        let zMin = Math.floor(absoluteZ - value) - originChunkZ * 16 - 1;
        let zMax = (Math.floor(absoluteZ + value) - originChunkZ * 16) + 1;

        xMin = Math.max(xMin, 0);
        xMax = Math.min(xMax, 16);
        yMin = Math.max(yMin, 1);
        yMax = Math.min(yMax, CHUNK_HEIGHT - 1); 
        zMin = Math.max(zMin, 0);
        zMax = Math.min(zMax, 16);
        
        let isWaterCave = false;

        // 1. Check for water nearby
        for (let x = xMin; x < xMax; x++) {
            for (let z = zMin; z < zMax; z++) {
                for (let y = yMax - 1; y >= yMin; y--) {
                    if (y >= CHUNK_HEIGHT || y < 0) continue;
                    
                    const blockId = chunk.getBlockType(new Vec3(x, y, z));
                    if (blockId === WATER || blockId === LAVA) {
                        isWaterCave = true;
                        break;
                    }
                }
                if (isWaterCave) break;
            }
            if (isWaterCave) break;
        }
        
        if (isWaterCave) {
            continue;
        }

        // 2. Carve the air space
        for (let x = xMin; x < xMax; x++) {
            let offsetX = (((x + originChunkX * 16) + 0.5) - absoluteX) / value;

            for (let z = zMin; z < zMax; z++) {
                let offsetZ = (((z + originChunkZ * 16) + 0.5) - absoluteZ) / value;

                for (let y = yMax - 1; y >= yMin; y--) {
                    let offsetY = ((y + 0.5) - absoluteY) / valueWithStrength;

                    if (offsetY > -0.7 && offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ < 1.0) {
                        const pos = new Vec3(x, y, z);
                        const currentId = chunk.getBlockType(pos);

                        // Carve out any solid block (Stone, Dirt, Grass, Sand, Log, Leaves)
                        if (currentId === STONE || currentId === DIRT || currentId === GRASS || currentId === SAND || currentId === LOG || currentId === LEAVES) {
                            if (y < 10) {
                                chunk.setBlockType(pos, LAVA);
                            } else {
                                chunk.setBlockType(pos, AIR);
                            }
                        }
                    }
                }
            }
        }
        
        if (isBeginning) {
            break;
        }
    }
}

function carveCaves(chunk, chunkX, chunkZ, baseSeed) {
    const areaSeed = baseSeed + (chunkX << 8) + chunkZ; 
    const random = new Random(areaSeed);

    const offset = CAVE_CHUNK_RANGE;

    for (let currentChunkX = chunkX - offset; currentChunkX <= chunkX + offset; currentChunkX++) {
        for (let currentChunkZ = chunkZ - offset; currentChunkZ <= chunkZ + offset; currentChunkZ++) {
            
            let num = random.nextInt(random.nextInt(random.nextInt(40) + 1) + 1);
            if (random.nextInt(15) !== 0) {
                num = 0;
            }

            for (let i = 0; i < num; i++) {
                let x = currentChunkX * 16 + random.nextInt(16);
                let y = random.nextInt(random.nextInt(120) + 8);
                let z = currentChunkZ * 16 + random.nextInt(16);

                let amount = 1;
                if (random.nextInt(4) === 0) {
                    generateCaveAtBlock(chunk, random, chunkX, chunkZ, 
                        x, y, z, 
                        1.0 + random.nextFloat() * 6, 
                        0.0, 0.0, 
                        -1, -1, 0.5
                    );
                    amount += random.nextInt(4);
                }

                for (let j = 0; j < amount; j++) {
                    let rotation1 = random.nextFloat() * Math.PI * 2.0;
                    let rotation2 = ((random.nextFloat() - 0.5) * 2.0) / 8;
                    let amplitude = random.nextFloat() * 2.0 + random.nextFloat();
                    
                    generateCaveAtBlock(chunk, random, chunkX, chunkZ, 
                        x, y, z, 
                        amplitude, rotation1, rotation2, 
                        0, 0, 1.0
                    );
                }
            }
        }
    }
}
// --- END: Cave Generation ---

// --- START: Tree Generation (New Logic and reduced chance) ---
function generateTrees(chunk, chunkX, chunkZ, baseSeed) {
    const random = new Random(baseSeed + chunkX * 100 + chunkZ + 789); 

    for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
            // Reduced chance of tree generation
            if (random.nextInt(100) > TREE_CHANCE) continue; 

            // 1. Find the top surface block (y is the block *above* the GRASS/DIRT)
            let surfaceY = -1;
            let groundId = AIR;
            for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
                const currentId = chunk.getBlockType(new Vec3(x, y, z));
                if (currentId !== AIR && currentId !== WATER && currentId !== LAVA) {
                    groundId = currentId; // The block the tree will sit on
                    surfaceY = y + 1;    // The starting Y of the log
                    break;
                }
            }

            if (surfaceY === -1) continue;

            const y = surfaceY; // Log base Y

            // Generate random height (4, 5, or 6)
            const height = random.nextInt(3) + 4; 

            // General height and chunk bounds check
            if (y < 1 || y + height + 1 >= CHUNK_HEIGHT) { 
                continue;
            }

            // Check if tree can grow here (Block below must be GRASS or DIRT)
            const typeIdBelowTree = groundId; 
            if (typeIdBelowTree !== GRASS && typeIdBelowTree !== DIRT) {
                 continue;
            }

            let canGrow = true;

            // 2. Check if we have enough space for the tree to grow (y to y + height + 1)
            for (let totalY = y; totalY <= y + height + 1; totalY++) {
                let radius = 1;

                // Define radius of the tree depending on the height
                if (totalY === y) {
                    radius = 0;
                }
                if (totalY >= (y + height + 1) - 2) {
                    radius = 2;
                }
                
                // Scan radius
                for (let totalX = x - radius; totalX <= x + radius; totalX++) {
                    for (let totalZ = z - radius; totalZ <= z + radius; totalZ++) {
                        
                        // Bounds check against current chunk boundaries (x, z in [0, 15])
                        if (totalX < 0 || totalX > 15 || totalZ < 0 || totalZ > 15) {
                            canGrow = false;
                            break;
                        }

                        // Check the existing block type
                        const checkPos = new Vec3(totalX, totalY, totalZ);
                        const typeId = chunk.getBlockType(checkPos);

                        // Check if we have just air or leaves in the way
                        if (typeId !== AIR && typeId !== LEAVES) {
                            canGrow = false;
                            break;
                        }
                    }
                    if (!canGrow) break;
                }
                if (!canGrow) break;
            }

            if (!canGrow) continue;


            // --- PLACE TREE ---

            // Set dirt below the tree (y-1)
            chunk.setBlockType(new Vec3(x, y - 1, z), DIRT);

            // Create leaves
            // Y range: from y + height - 3 up to y + height (4 layers of leaves)
            for (let totalY = (y + height) - 3; totalY <= y + height; totalY++) {
                const offsetY = totalY - (y + height); // 0 at the top, -1, -2, -3 below

                // Radius calculation: 1, 1, 2, 2 from top to bottom
                const radius = Math.floor(1 - offsetY / 2); 

                // Create leave ring
                for (let totalX = x - radius; totalX <= x + radius; totalX++) {
                    const offsetX = totalX - x;
                    for (let totalZ = z - radius; totalZ <= z + radius; totalZ++) {
                        const offsetZ = totalZ - z;
                        
                        // Skip corners for a rounded look AND skip if random chance is 0 (except at the very top)
                        if (Math.abs(offsetX) !== radius || Math.abs(offsetZ) !== radius || (random.nextInt(2) !== 0 && offsetY !== 0)) {
                            const leafPos = new Vec3(totalX, totalY, totalZ);
                            
                            // Bounds check
                            if (leafPos.x < 0 || leafPos.x > 15 || leafPos.z < 0 || leafPos.z > 15 || totalY < y || totalY >= CHUNK_HEIGHT) continue;

                            const typeId = chunk.getBlockType(leafPos);
                            
                            // Only set leaves if it's air or other leaves (to fill in)
                            if (typeId === AIR || typeId === LEAVES) {
                                chunk.setBlockType(leafPos, LEAVES);
                            }
                        }
                    }
                }
            }

            // Create tree trunk
            for (let i = 0; i < height; i++) {
                const logPos = new Vec3(x, y + i, z);
                const typeId = chunk.getBlockType(logPos);
                
                // Only set log if it's air or leaves
                if (typeId === AIR || typeId === LEAVES) {
                    chunk.setBlockType(logPos, LOG);
                }
            }
        }
    }
}
// --- END: Tree Generation ---


// --- START: Ore Generation ---
function generateOreVein(chunk, random, x, y, z, oreId, veinSize, veinMaxRange) {
    let currentX = x;
    let currentY = y;
    let currentZ = z;
    
    // Simple random walk for the vein
    for (let i = 0; i < veinSize; i++) {
        const pos = new Vec3(currentX, currentY, currentZ);
        
        // Only replace STONE blocks
        if (chunk.getBlockType(pos) === STONE) {
            chunk.setBlockType(pos, oreId);
        }
        
        // Randomly adjust position
        currentX += random.nextInt(3) - 1; // -1, 0, or 1
        currentY += random.nextInt(3) - 1; 
        currentZ += random.nextInt(3) - 1; 
        
        // Clamp position to chunk bounds
        currentX = Math.min(Math.max(currentX, 0), 15);
        currentZ = Math.min(Math.max(currentZ, 0), 15);
        currentY = Math.min(Math.max(currentY, 1), CHUNK_HEIGHT - 1); 
        
        // Prevent excessive spread
        if (Math.abs(currentX - x) > veinMaxRange || 
            Math.abs(currentY - y) > veinMaxRange || 
            Math.abs(currentZ - z) > veinMaxRange) {
            break;
        }
    }
}

function generateOres(chunk, chunkX, chunkZ, baseSeed) {
    const random = new Random(baseSeed + chunkX * 100 + chunkZ + 12345); 

    const oreData = [
        [IRON_ORE, 60, 36, 10, 5], // More iron: more attempts, slightly larger veins
        [GOLD_ORE, 32, 4, 5, 2],   // Less gold: fewer attempts, smaller veins
        [DIAMOND_ORE, 15, 1, 4, 1] // Much less diamond: only 1 attempt, smaller veins
    ];

    for (const [oreId, maxY, attempts, avgSize, maxRange] of oreData) {
        for (let i = 0; i < attempts; i++) {
            const x = random.nextInt(16);
            const z = random.nextInt(16);
            const y = random.nextInt(maxY); 
            const veinSize = random.nextInt(avgSize) + 4; 
            
            generateOreVein(chunk, random, x, y, z, oreId, veinSize, maxRange);
        }
    }
}
// --- END: Ore Generation ---


module.exports = {
    name: 'perlin',
    createChunkData: function(chunkX, chunkZ, worldName, worldData) {
        const chunk = new Chunk();
        const worldBlockChanges = (worldData && worldData.blockChanges) || {};
        
        let baseSeed = 1337;
        if (worldData && worldData.seed) {
            baseSeed = (typeof worldData.seed === 'string') ? new Random(worldData.seed).nextInt() : worldData.seed;
        }

        // 1. GENERATE BASE TERRAIN (Stone, Water, Air)
        for (let x = 0; x < 16; x++) {
            for (let z = 0; z < 16; z++) {
                const gx = chunkX * 16 + x;
                const gz = chunkZ * 16 + z;

                const n = octaveNoise(gx, gz, OCTAVES, PERSISTENCE, NOISE_SCALE);
                const height = Math.max(1, Math.floor(64 + n * AMPLITUDE));

                for (let y = 0; y < CHUNK_HEIGHT; y++) {
                    let typeId = AIR;
                    
                    if (y === 0) {
                         typeId = BEDROCK;
                    } else if (y <= height) {
                         typeId = STONE;
                    } else if (y < SEA_LEVEL) {
                         typeId = WATER;
                    }

                    chunk.setBlockType(new Vec3(x, y, z), typeId);
                    chunk.setSkyLight(new Vec3(x, y, z), 15);
                    chunk.setBlockLight(new Vec3(x, y, z), 0);
                }

                chunk.setBiome(new Vec3(x, 0, z), 1);
            }
        }
        
        // 2. NATURALIZE & BIOME SURFACE (biome-aware surface, sand, dirt, etc.)
        // Also assign biome per column for later use
        const biomeMap = Array.from({ length: CHUNK_SIZE_XZ }, () => Array(CHUNK_SIZE_XZ));
        for (let x = 0; x < CHUNK_SIZE_XZ; x++) {
            for (let z = 0; z < CHUNK_SIZE_XZ; z++) {
                const gx = chunkX * 16 + x;
                const gz = chunkZ * 16 + z;
                const biome = getBiomeAt(gx, gz, baseSeed);
                biomeMap[x][z] = biome;
                const biomeInfo = BIOME_DATA[biome];
                let dirtDepth = 0;
                const maxDirtDepth = 4;
                for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
                    const pos = new Vec3(x, y, z);
                    let currentId = chunk.getBlockType(pos);
                    if (currentId === AIR || currentId === WATER || currentId === LAVA) {
                        dirtDepth = maxDirtDepth;
                        continue;
                    }
                    if (currentId === STONE) {
                        if (dirtDepth > 0) {
                            const posAbove = new Vec3(x, y + 1, z);
                            let idAbove = y < CHUNK_HEIGHT - 1 ? chunk.getBlockType(posAbove) : AIR;
                            if (dirtDepth === maxDirtDepth) {
                                let newBlockId = STONE;
                                if (idAbove === WATER) {
                                    // Desert biomes have more sand under water
                                    newBlockId = (biome === BIOME_DESERT || Math.random() < biomeInfo.sandChance) ? SAND : DIRT;
                                } else if (idAbove === AIR) {
                                    if (biome === BIOME_DESERT) {
                                        newBlockId = SAND;
                                    } else if (y > SEA_LEVEL) {
                                        newBlockId = biomeInfo.surface;
                                    } else if (y >= SEA_LEVEL) {
                                        newBlockId = (Math.random() < biomeInfo.sandChance) ? SAND : biomeInfo.subsurface;
                                    } else {
                                        newBlockId = biomeInfo.subsurface;
                                    }
                                }
                                if (newBlockId !== STONE) {
                                    chunk.setBlockType(pos, newBlockId);
                                }
                            } else {
                                // Subsurface layers
                                chunk.setBlockType(pos, biomeInfo.subsurface);
                            }
                            dirtDepth--;
                        }
                    }
                    if (y < 5) {
                        chunk.setBlockType(pos, BEDROCK);
                    }
                }
                // Set biome for this column (for vanilla clients)
                chunk.setBiome(new Vec3(x, 0, z), biomeInfo.biomeId);
            }
        }

        // After naturalization, convert exposed dirt to grass (only for non-desert biomes)
        for (let x = 0; x < CHUNK_SIZE_XZ; x++) {
            for (let z = 0; z < CHUNK_SIZE_XZ; z++) {
                const biome = biomeMap[x][z];
                if (biome === BIOME_DESERT) continue;
                for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
                    const pos = new Vec3(x, y, z);
                    if (chunk.getBlockType(pos) === DIRT && chunk.getBlockType(new Vec3(x, y + 1, z)) === AIR) {
                        chunk.setBlockType(pos, GRASS);
                        break;
                    }
                }
            }
        }

        // --- SAND AND GRAVEL PATCHES NEAR OCEAN (biome-aware patches) ---
        (function generateSandGravelPatches() {
            for (let x = 0; x < CHUNK_SIZE_XZ; x++) {
                for (let z = 0; z < CHUNK_SIZE_XZ; z++) {
                    const biome = biomeMap[x][z];
                    const biomeInfo = BIOME_DATA[biome];
                    // Only consider columns near sea level
                    for (let y = SEA_LEVEL + 2; y >= SEA_LEVEL - 4; y--) {
                        const pos = new Vec3(x, y, z);
                        const blockId = chunk.getBlockType(pos);
                        if (blockId !== DIRT && blockId !== GRASS && blockId !== SAND) continue;

                        // Check for adjacent water (in 8 directions)
                        let nearWater = false;
                        for (let dx = -1; dx <= 1 && !nearWater; dx++) {
                            for (let dz = -1; dz <= 1 && !nearWater; dz++) {
                                if (dx === 0 && dz === 0) continue;
                                const nx = x + dx;
                                const nz = z + dz;
                                if (nx < 0 || nx >= CHUNK_SIZE_XZ || nz < 0 || nz >= CHUNK_SIZE_XZ) continue;
                                const neighbor = chunk.getBlockType(new Vec3(nx, y, nz));
                                if (neighbor === WATER) {
                                    nearWater = true;
                                }
                            }
                        }
                        if (!nearWater) continue;

                        // Per-patch RNG seeded by world coords to avoid coherent patterns
                        const gx = chunkX * 16 + x;
                        const gz = chunkZ * 16 + z;
                        const seed = (baseSeed + gx * 374761393 + gz * 668265263 + y * 9576890767) >>> 0;
                        const rng = new Random(seed + 22222);

                        // Decide whether to create a patch and which type
                        const r = rng.nextFloat();
                        let chosen = null;
                        if (r < biomeInfo.sandChance) chosen = SAND;
                        else if (r < biomeInfo.sandChance + biomeInfo.gravelChance) chosen = GRAVEL;
                        if (!chosen) continue;

                        // Patch radius depends on biome and type
                        let radius = 1;
                        if (chosen === SAND) {
                            // larger, more variable sand patches (deserts get the largest)
                            radius = rng.nextInt(biome === BIOME_DESERT ? 6 : 4) + 2; // desert: 2-7, others: 2-5
                        } else {
                            radius = rng.nextInt(3) + 1; // gravel: 1-3
                        }

                        // Grow an irregular blob centered at (x,y,z)
                        for (let dx = -radius; dx <= radius; dx++) {
                            for (let dz = -radius; dz <= radius; dz++) {
                                const dist2 = dx * dx + dz * dz;
                                // irregular shape: allow some randomness to cut corners and make blobs chunkier
                                const fillThreshold = (radius * radius) - (rng.nextFloat() * radius * 0.9);
                                if (dist2 > fillThreshold) continue;

                                const nx = x + dx;
                                const nz = z + dz;
                                if (nx < 0 || nx >= CHUNK_SIZE_XZ || nz < 0 || nz >= CHUNK_SIZE_XZ) continue;

                                // replace surface and two blocks below to give depth
                                for (let dy = 0; dy >= -2; dy--) {
                                    const py = y + dy;
                                    if (py < 1 || py >= CHUNK_HEIGHT) continue;
                                    const targetPos = new Vec3(nx, py, nz);
                                    const targetId = chunk.getBlockType(targetPos);
                                    // Only replace surface/subsurface materials
                                    if (targetId === DIRT || targetId === GRASS || targetId === SAND) {
                                        chunk.setBlockType(targetPos, chosen);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        })();

        // 3. CARVE CAVES - Cuts through surface/subsurface layers
        carveCaves(chunk, chunkX, chunkZ, baseSeed);
        
        // 4. GENERATE ORES - Replaces only remaining STONE blocks deep underground
        generateOres(chunk, chunkX, chunkZ, baseSeed);

        // 4.5 GENERATE CAVE MUSHROOMS - place mushrooms in low, enclosed cave spaces
        (function generateCaveMushrooms() {
            const randBase = baseSeed + chunkX * 100 + chunkZ + 98765;
            for (let x = 0; x < CHUNK_SIZE_XZ; x++) {
                for (let z = 0; z < CHUNK_SIZE_XZ; z++) {
                    const gx = chunkX * 16 + x;
                    const gz = chunkZ * 16 + z;
                    const seed = (randBase + gx * 374761393 + gz * 668265263) >>> 0;
                    const rng = new Random(seed + 33333);

                    // scan downwards for candidate cave air blocks
                    for (let y = CHUNK_HEIGHT - 2; y >= 5; y--) {
                        if (y > 50) continue; // only fairly deep / underground
                        const pos = new Vec3(x, y, z);
                        if (chunk.getBlockType(pos) !== AIR) continue;
                        const belowId = chunk.getBlockType(new Vec3(x, y - 1, z));
                        // must stand on stone/dirt and be low enough
                        if (belowId !== STONE && belowId !== DIRT) continue;

                        // rough ceiling check: find a solid block within 1-4 blocks above
                        let ceilingFound = false;
                        for (let h = 1; h <= 4; h++) {
                            const aboveId = chunk.getBlockType(new Vec3(x, y + h, z));
                            if (aboveId !== AIR) { ceilingFound = true; break; }
                        }
                        if (!ceilingFound) continue;

                        // small chance to place a mushroom in this cave cell
                        if (rng.nextFloat() < 0.025) {
                            const mush = (rng.nextInt(2) === 0) ? BROWN_MUSHROOM : RED_MUSHROOM;
                            chunk.setBlockType(pos, mush);
                        }
                    }
                }
            }
        })();

        // 5. GENERATE TREES - Places trees on final GRASS blocks (biome-aware)
        // helper: place a single tree at (x,z) if possible
        function placeTreeAtColumn(x, z, rng) {
            // Find surface
            let surfaceY = -1;
            let groundId = AIR;
            for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
                const currentId = chunk.getBlockType(new Vec3(x, y, z));
                if (currentId !== AIR && currentId !== WATER && currentId !== LAVA) {
                    groundId = currentId;
                    surfaceY = y + 1;
                    break;
                }
            }
            if (surfaceY === -1) return;
            const y = surfaceY;
            // Only grow on GRASS or DIRT
            if (groundId !== GRASS && groundId !== DIRT) return;

            // Random height
            const height = rng.nextInt(3) + 4;
            if (y < 1 || y + height + 1 >= CHUNK_HEIGHT) return;

            // Check space
            for (let totalY = y; totalY <= y + height + 1; totalY++) {
                let radius = 1;
                if (totalY === y) radius = 0;
                if (totalY >= (y + height + 1) - 2) radius = 2;
                for (let totalX = x - radius; totalX <= x + radius; totalX++) {
                    for (let totalZ = z - radius; totalZ <= z + radius; totalZ++) {
                        if (totalX < 0 || totalX > 15 || totalZ < 0 || totalZ > 15) return;
                        const typeId = chunk.getBlockType(new Vec3(totalX, totalY, totalZ));
                        if (typeId !== AIR && typeId !== LEAVES) return;
                    }
                }
            }

            // place dirt under trunk
            chunk.setBlockType(new Vec3(x, y - 1, z), DIRT);

            // leaves
            for (let totalY = (y + height) - 3; totalY <= y + height; totalY++) {
                const offsetY = totalY - (y + height);
                const radius = Math.floor(1 - offsetY / 2);
                for (let totalX = x - radius; totalX <= x + radius; totalX++) {
                    for (let totalZ = z - radius; totalZ <= z + radius; totalZ++) {
                        if (totalX < 0 || totalX > 15 || totalZ < 0 || totalZ > 15) continue;
                        if (Math.abs(totalX - x) !== radius || Math.abs(totalZ - z) !== radius || (rng.nextInt(2) !== 0 && offsetY !== 0)) {
                            const leafPos = new Vec3(totalX, totalY, totalZ);
                            const typeId = chunk.getBlockType(leafPos);
                            if (typeId === AIR || typeId === LEAVES) chunk.setBlockType(leafPos, LEAVES);
                        }
                    }
                }
            }

            // trunk
            for (let i = 0; i < height; i++) {
                const logPos = new Vec3(x, y + i, z);
                const typeId = chunk.getBlockType(logPos);
                if (typeId === AIR || typeId === LEAVES) chunk.setBlockType(logPos, LOG);
            }
        }

        (function generateBiomeTrees() {
            for (let x = 0; x < CHUNK_SIZE_XZ; x++) {
                for (let z = 0; z < CHUNK_SIZE_XZ; z++) {
                    const biome = biomeMap[x][z];
                    const biomeInfo = BIOME_DATA[biome];
                    if (biomeInfo.treeChance > 0) {
                        const gx = chunkX * 16 + x;
                        const gz = chunkZ * 16 + z;
                        const seed = (baseSeed + gx * 374761393 + gz * 668265263) >>> 0;
                        const rng = new Random(seed + 789);
                        if (rng.nextFloat() < biomeInfo.treeChance) {
                            placeTreeAtColumn(x, z, rng);
                        }
                    }
                }
            }
        })();

        // 6. GENERATE PLANTS - Place flowers and mushrooms on top of grass (biome-aware)
        (function generateBiomePlants() {
            for (let x = 0; x < CHUNK_SIZE_XZ; x++) {
                for (let z = 0; z < CHUNK_SIZE_XZ; z++) {
                    const biome = biomeMap[x][z];
                    const biomeInfo = BIOME_DATA[biome];
                    if (biomeInfo.plantChance > 0) {
                        const gx = chunkX * 16 + x;
                        const gz = chunkZ * 16 + z;
                        // mix world coords into seed to avoid chunk-local stripe patterns
                        const seed = (baseSeed + gx * 374761393 + gz * 668265263) >>> 0;
                        const random = new Random(seed + 54321);
                        // Find the highest grass block in this column
                        for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
                            const pos = new Vec3(x, y, z);
                            if (chunk.getBlockType(pos) === GRASS && chunk.getBlockType(new Vec3(x, y + 1, z)) === AIR) {
                                if (random.nextFloat() < biomeInfo.plantChance) {
                                    const plantIds = [YELLOW_FLOWER, RED_FLOWER, BROWN_MUSHROOM, RED_MUSHROOM];
                                    const plantId = plantIds[random.nextInt(plantIds.length)];
                                    chunk.setBlockType(new Vec3(x, y + 1, z), plantId);
                                }
                                break;
                            }
                        }
                    }
                }
            }
        })();

        // 6. Apply saved block changes overlay (player-placed blocks)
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