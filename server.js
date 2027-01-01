require('dotenv').config();
const app = require('./src/app');
const db = require('./src/config/database');
const port = Number(process.env.PORT || 3000);
const server = app.listen(port);
server.once('listening', () => console.log(`BGPro listening on port ${server.address().port}`));
let stopping = false;
function shutdown() {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();
    server.close(async (err) => {
        try { await db.destroy(); }
        catch (error) { console.error('Database shutdown failed'); err = err || error; }
        clearTimeout(timeout);
        process.exitCode = err ? 1 : 0;
    });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('error', async (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use (EADDRINUSE). Check the running server before starting another one.`);
    } else {
        console.error('Server startup failed:', err.code || err.name);
    }
    try { await db.destroy(); } finally { process.exitCode = 1; }
});
