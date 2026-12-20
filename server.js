'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const PORT = Number(process.env.PORT || 3000);
const rooms = new Map();

app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/manifest.webmanifest', (_req, res) => res.sendFile(path.join(__dirname, 'manifest.webmanifest')));
app.get('/icon.svg', (_req, res) => res.sendFile(path.join(__dirname, 'icon.svg')));
app.get('/service-worker.js', (_req, res) => res.sendFile(path.join(__dirname, 'service-worker.js')));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'ipl-auction-arena' }));

function cleanText(value, max = 48) {
  return String(value ?? '').trim().slice(0, max);
}
function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}
function snapshot(room) {
  room.game.participants = [...room.participants.values()].map(({ name, teamId, isHost }) => ({ name, teamId, isHost }));
  return JSON.parse(JSON.stringify(room.game));
}
function emitState(room) {
  io.to(room.code).emit('room-state', snapshot(room));
}
function ackError(ack, message) {
  if (typeof ack === 'function') ack({ ok: false, error: message });
}
function validateSetup(payload) {
  const teams = Array.isArray(payload.teams) ? payload.teams : [];
  const players = Array.isArray(payload.players) ? payload.players : [];
  if (teams.length < 2 || teams.length > 16) throw new Error('Please add between 2 and 16 teams.');
  if (players.length < 1) throw new Error('Add at least one player before starting.');
  const teamIds = new Set();
  for (const team of teams) {
    if (!cleanText(team.name) || !cleanText(team.id)) throw new Error('Every team needs a name.');
    if (teamIds.has(team.id)) throw new Error('Team IDs must be unique.');
    teamIds.add(team.id);
  }
  const purse = Number(payload.settings?.startingPurse);
  const increment = Number(payload.settings?.increment);
  if (!Number.isFinite(purse) || purse <= 0) throw new Error('Starting purse must be greater than zero.');
  if (!Number.isFinite(increment) || increment <= 0) throw new Error('Bid increment must be greater than zero.');
}
function createGame(payload) {
  const teams = payload.teams.map(team => ({
    id: cleanText(team.id, 40), name: cleanText(team.name), short: cleanText(team.short, 8),
    color: /^#[0-9a-f]{6}$/i.test(team.color) ? team.color : '#d8a94e',
    purse: Number(payload.settings.startingPurse), squad: []
  }));
  const players = payload.players.map((p, i) => ({
    id: cleanText(p.id, 60) || `p-${i + 1}`,
    name: cleanText(p.name, 60), role: cleanText(p.role, 28) || 'Player',
    country: cleanText(p.country, 36) || 'India',
    basePrice: Math.max(0.05, Number(p.basePrice) || 0.2), round: Number(p.round)||1,
    status: 'available', soldTo: null, soldPrice: null
  })).filter(p => p.name);
  // Shuffle independently within each round so Round 1 contains only A-list players,
  // Round 2 only B-list, and so on. The order is fixed for the entire auction.
  const shuffledPlayers = [];
  for (let round = 1; round <= 4; round++) {
    const group = players.filter(p => (p.round || 1) === round);
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [group[i], group[j]] = [group[j], group[i]];
    }
    shuffledPlayers.push(...group);
  }
  return {
    settings: {
      startingPurse: Number(payload.settings.startingPurse),
      increment: Number(payload.settings.increment),
      squadLimit: Number(payload.settings.squadLimit) || 25,
      overseasLimit: Number(payload.settings.overseasLimit) || 8
    },
    teams, players: shuffledPlayers, currentPlayerId: null, currentBid: 0, leadingTeamId: null,
    bidCount: 0, history: [], participants: [], round: 1, status: 'live'
  };
}
function findTeam(game, teamId) { return game.teams.find(t => t.id === teamId); }
function findCurrent(game) { return game.players.find(p => p.id === game.currentPlayerId); }
function isOverseas(player) { return !['India', 'Indian'].includes(player.country); }
function teamCanBuy(game, team, player, price) {
  if (!team) return 'Team not found.';
  if (team.squad.length >= game.settings.squadLimit) return `${team.name} has reached its squad limit.`;
  if (isOverseas(player) && team.squad.filter(p => isOverseas(p)).length >= game.settings.overseasLimit) return `${team.name} has reached its overseas-player limit.`;
  if (team.purse + 0.000001 < price) return `${team.name} does not have enough purse.`;
  return null;
}

io.on('connection', socket => {
  socket.on('create-room', (payload = {}, ack) => {
    try {
      validateSetup(payload);
      const code = makeCode();
      const room = {
        code,
        hostSocketId: socket.id,
        participants: new Map([[socket.id, { name: cleanText(payload.displayName, 28) || 'Auctioneer', teamId: null, isHost: true }]]),
        game: createGame(payload)
      };
      rooms.set(code, room);
      socket.join(code);
      const state = snapshot(room);
      if (typeof ack === 'function') ack({ ok: true, roomCode: code, state, isHost: true, teamId: null });
      emitState(room);
    } catch (err) { ackError(ack, err.message || 'Could not create room.'); }
  });

  socket.on('lookup-room', ({ roomCode } = {}, ack) => {
    const code = cleanText(roomCode, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) return ackError(ack, 'Room not found. Check the code and try again.');
    if (typeof ack === 'function') ack({ ok: true, roomCode: code, teams: room.game.teams, settings: room.game.settings });
  });

  socket.on('join-room', ({ roomCode, displayName, teamId } = {}, ack) => {
    const code = cleanText(roomCode, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) return ackError(ack, 'Room not found. Ask the host for the latest room code.');
    const team = findTeam(room.game, teamId);
    if (!team) return ackError(ack, 'Choose a valid team seat.');
    const occupied = [...room.participants.values()].some(p => p.teamId === teamId);
    if (occupied) return ackError(ack, 'That team seat is already taken. Choose another team.');
    room.participants.set(socket.id, { name: cleanText(displayName, 28) || 'Team Owner', teamId, isHost: false });
    socket.join(code);
    const state = snapshot(room);
    if (typeof ack === 'function') ack({ ok: true, roomCode: code, state, isHost: false, teamId });
    emitState(room);
  });

  socket.on('room-action', ({ roomCode, action, data = {} } = {}, ack) => {
    const code = cleanText(roomCode, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) return ackError(ack, 'This auction room no longer exists.');
    const participant = room.participants.get(socket.id);
    if (!participant) return ackError(ack, 'Join the room before taking part.');
    const game = room.game;
    try {
      if (action === 'next-player') {
        if (!participant.isHost) throw new Error('Only the auctioneer can call the next player.');
        if (game.currentPlayerId) throw new Error('Close the current player before calling the next player.');
        if (game.status === 'complete') throw new Error('All four rounds are already complete.');
        let player = game.players.find(p => p.status === 'available' && (p.round || 1) === game.round);
        while (!player && game.round < 4) {
          game.round += 1;
          player = game.players.find(p => p.status === 'available' && (p.round || 1) === game.round);
        }
        if (!player) {
          game.round = 4;
          game.status = 'complete';
        } else {
          player.status = 'current';
          game.currentPlayerId = player.id;
          game.currentBid = player.basePrice;
          game.leadingTeamId = null;
          game.bidCount = 0;
        }
      } else if (action === 'bid') {
        if (participant.isHost || !participant.teamId) throw new Error('Join with a team seat to place bids.');
        const player = findCurrent(game);
        if (!player) throw new Error('There is no active player right now.');
        if (game.leadingTeamId === participant.teamId) throw new Error('Another team must bid before you can raise again.');
        const team = findTeam(game, participant.teamId);
        const amount = game.bidCount === 0 ? player.basePrice : +(game.currentBid + game.settings.increment).toFixed(2);
        const problem = teamCanBuy(game, team, player, amount);
        if (problem) throw new Error(problem);
        game.currentBid = amount;
        game.leadingTeamId = team.id;
        game.bidCount += 1;
        game.history.unshift({ player: player.name, teamId: team.id, teamName: team.name, amount, action: 'BID', at: new Date().toISOString() });
        game.history = game.history.slice(0, 40);
      } else if (action === 'mark-sold') {
        if (!participant.isHost) throw new Error('Only the auctioneer can close the bid.');
        const player = findCurrent(game);
        if (!player || !game.leadingTeamId) throw new Error('No team has placed a bid for this player yet.');
        const team = findTeam(game, game.leadingTeamId);
        const problem = teamCanBuy(game, team, player, game.currentBid);
        if (problem) throw new Error(problem);
        team.purse = +(team.purse - game.currentBid).toFixed(2);
        team.squad.push({ ...player, status: 'sold', soldTo: team.id, soldPrice: game.currentBid });
        player.status = 'sold'; player.soldTo = team.id; player.soldPrice = game.currentBid;
        game.history.unshift({ player: player.name, teamId: team.id, teamName: team.name, amount: game.currentBid, action: 'SOLD', at: new Date().toISOString() });
        game.currentPlayerId = null; game.currentBid = 0; game.leadingTeamId = null; game.bidCount = 0;
      } else if (action === 'mark-unsold') {
        if (!participant.isHost) throw new Error('Only the auctioneer can mark a player unsold.');
        const player = findCurrent(game);
        if (!player) throw new Error('There is no active player.');
        player.status = 'unsold';
        game.history.unshift({ player: player.name, teamId: null, teamName: 'UNSOLD', amount: 0, action: 'UNSOLD', at: new Date().toISOString() });
        game.currentPlayerId = null; game.currentBid = 0; game.leadingTeamId = null; game.bidCount = 0;
      } else if (action === 'skip-player') {
        if (!participant.isHost) throw new Error('Only the auctioneer can skip a player.');
        const player = findCurrent(game);
        if (!player) throw new Error('There is no active player.');
        player.status = 'skipped';
        game.history.unshift({ player: player.name, teamId: null, teamName: 'SKIPPED', amount: 0, action: 'SKIP', at: new Date().toISOString() });
        game.currentPlayerId = null; game.currentBid = 0; game.leadingTeamId = null; game.bidCount = 0;
      } else {
        throw new Error('Unknown auction action.');
      }
      if (!game.currentPlayerId && !game.players.some(p => p.status === 'available')) {
        game.round = 4;
        game.status = 'complete';
      }
      if (typeof ack === 'function') ack({ ok: true });
      emitState(room);
    } catch (err) { ackError(ack, err.message || 'Action could not be completed.'); }
  });

  socket.on('disconnect', () => {
    for (const room of rooms.values()) {
      if (room.participants.delete(socket.id)) emitState(room);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`IPL Auction Arena running on http://localhost:${PORT}`);
});
