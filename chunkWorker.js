const { parentPort } = require('worker_threads');
const { createChunkData } = require('./serverGenUtils');
const Chunk = require('prismarine-chunk')('1.8');
const Vec3 = require('vec3');
const log = require('./logger');

parentPort.on('message', ({ cx, cz, worldName, worldData }) => {
    try {
        //log.debug('ChunkWorker', `Loading chunk ${cx},${cz} for world ${worldName}`);
        const jsonData = createChunkData(Chunk, cx, cz, worldName, worldData); 
        parentPort.postMessage({ cx, cz, data: { cx: cx, cz: cz, worldName: worldName, chunkData: jsonData } });
    } catch (err) {
        //parentPort.postMessage({ error: err.message, stack: err.stack, cx, cz });
        log.error('ChunkWorker', `Error generating chunk ${cx},${cz}: ${err.message}`);
    }
});