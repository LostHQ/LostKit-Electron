const { ipcRenderer } = require('electron');

let worlds = [];
let currentWorldType = 'members';
// The server this window plays, and the one whose worlds are shown. They
// differ when you look at the other server's worlds.
let playingEra = '2005';
let viewedEra = null;
let isSecondWindow = false;
let loadSeq = 0;

// 2004 worlds come from LostHQ's world list; 2005 from the main process, which
// reads the official server list (there is no 2005 list on LostHQ yet).
async function fetchWorldsFor(era) {
    if (era === '2005') return ipcRenderer.invoke('get-2005-worlds');
    const response = await fetch('https://2004.losthq.rs/pages/api/worlds.php');
    return response.json();
}

async function loadWorlds() {
    if (!viewedEra) {
        const info = await ipcRenderer.invoke('get-game-era').catch(() => null);
        if (info) { playingEra = info.era; isSecondWindow = !!info.secondWindow; }
        viewedEra = playingEra;
    }
    paintEraSelector();
    const seq = ++loadSeq;
    document.getElementById('content').innerHTML = '<div class="loading">Loading worlds...</div>';
    try {
        const list = await fetchWorldsFor(viewedEra);
        if (seq !== loadSeq) return;            // a newer load (era toggle) won
        worlds = list;
        displayWorlds();
        // Measure latency for each world in the background
        worlds.forEach(world => { if (!world.offline) measureWorldLatency(world); });
    } catch (error) {
        console.error('Failed to load worlds:', error);
        document.getElementById('content').innerHTML = '<div class="loading">Failed to load worlds. Please try again.</div>';
    }
}

function selectEra(era) {
    if (era === viewedEra) return;
    viewedEra = era;
    loadWorlds();
}

function paintEraSelector() {
    ['2004', '2005'].forEach(era => {
        const btn = document.getElementById('era-' + era);
        if (!btn) return;
        btn.classList.toggle('active', era === viewedEra);
        btn.title = era === playingEra ? `${era} - playing in this window` : `Show ${era} worlds`;
    });
    // Looking at the other server's worlds: say what picking one will do.
    const note = document.getElementById('era-note');
    if (!note) return;
    if (viewedEra === playingEra) { note.style.display = 'none'; return; }
    note.textContent = isSecondWindow
        ? `This window plays ${playingEra}. Picking a world switches it to ${viewedEra}.`
        : `This window plays ${playingEra}. Pick a world to switch, or to play ${viewedEra} in a new window.`;
    note.style.display = 'block';
}

ipcRenderer.on('game-era-changed', (event, info) => {
    playingEra = info.era;
    paintEraSelector();
});

function selectWorldType(type) {
    currentWorldType = type;

    document.getElementById('free-btn').classList.toggle('active', type === 'free');
    document.getElementById('members-btn').classList.toggle('active', type === 'members');
    
    displayWorlds();
}

function displayWorlds() {
    const content = document.getElementById('content');
    content.innerHTML = '<div class="world-grid"></div>';
    const grid = content.querySelector('.world-grid');

    const filteredWorlds = worlds.filter(world => {
        if (currentWorldType === 'free') {
            return !world.p2p;
        } else {
            return world.p2p;
        }
    });

    // Calculate total players for filtered worlds
    const totalPlayers = filteredWorlds.reduce((sum, world) => sum + (parseInt(world.count) || 0), 0);
    const totalPlayersDiv = document.getElementById('total-players');
    if (totalPlayersDiv) {
        totalPlayersDiv.textContent = `Total players: ${totalPlayers}`;
    }

    filteredWorlds.forEach(world => {
        const item = document.createElement('div');
        item.className = 'world-item';
        item.id = `world-${world.world}`;

        // Get latency if available, otherwise show "measuring..."
        const latency = world.latency !== undefined ? world.latency : null;
        const latencyColor = latency ? getLatencyColor(latency) : '#888888';
        const latencyText = latency ? `${latency}ms` : 'measuring...';

        if (world.offline) {
            item.classList.add('offline');
            item.innerHTML = `
                <div class="world-title">World ${world.world}</div>
                <div class="world-players">Offline</div>
            `;
            grid.appendChild(item);
            return;
        }

        // A null count means the 2005 list could not be read and the fixed
        // fallback list is showing: the world works, its count is unknown.
        const players = world.count == null ? '? Online' : `${world.count} Online`;
        item.innerHTML = `
            <div class="world-title">World ${world.world}</div>
            <div class="world-players">${players}</div>
            <div class="world-latency" style="color: ${latencyColor};">${latencyText}</div>
        `;
        if (world.location) item.title = world.location;

        item.onclick = () => selectWorld(world);
        grid.appendChild(item);
    });
}

async function measureWorldLatency(world) {
    try {
        // Ping the world by making a HEAD request to measure latency
        const startTime = performance.now();
        await fetch(world.hd, { method: 'HEAD', mode: 'no-cors' });
        const endTime = performance.now();
        const latency = Math.round(endTime - startTime);
        
        // Store latency in world object
        world.latency = latency;
        
        // Update the display element if it exists
        const worldItem = document.getElementById(`world-${world.world}`);
        if (worldItem) {
            const latencyElement = worldItem.querySelector('.world-latency');
            const latencyColor = getLatencyColor(latency);
            latencyElement.textContent = `${latency}ms`;
            latencyElement.style.color = latencyColor;
        }
    } catch (error) {
        console.error(`Failed to measure latency for world ${world.world}:`, error);
        // If measurement fails, still update the display
        world.latency = -1;
    }
}

function getLatencyColor(latency) {
    // Color coding based on latency thresholds
    if (latency <= 50) {
        return '#00ff00'; // Green - excellent
    } else if (latency <= 80) {
        return '#ffff00'; // Yellow - good
    } else if (latency <= 120) {
        return '#ff8800'; // Orange - fair
    } else {
        return '#ff0000'; // Red - poor
    }
}

function selectWorld(world) {
    const isHighDetail = document.getElementById('high-detail-checkbox').checked;
    const url = isHighDetail ? world.hd : world.ld;
    // \u00B7 is the "·" separator, escaped: this page declares no charset, so a
    // literal non-ASCII character would arrive garbled.
    const title = `W${world.world} ${isHighDetail ? 'HD' : 'LD'} \u00B7 ${viewedEra}`;
    ipcRenderer.send('select-world', url, title);
}

function refreshWorlds() {
    loadWorlds();
}

function goBack() {
    ipcRenderer.send('switch-nav-view', 'nav');
}

window.onload = loadWorlds;