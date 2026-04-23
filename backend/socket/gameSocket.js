const jwt = require('jsonwebtoken');
const { query } = require('../config/db');
const logger = require('../config/logger');

// Track connected players per game
const gameRooms = new Map();

const setupSocketHandlers = (io) => {
  // Middleware: authenticate socket connections
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.query.token;
      if (token) {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const result = await query('SELECT id, name, phone FROM users WHERE id = $1', [decoded.userId]);
        if (result.rows[0]) {
          socket.user = result.rows[0];
        }
      }
    } catch {}
    next();
  });

  io.on('connection', (socket) => {
    logger.info(`Socket connected: ${socket.id} | User: ${socket.user?.id || 'anonymous'}`);

    // Join game room
    socket.on('join_game', async (gameId) => {
      if (!socket.user) {
        socket.emit('error', { message: 'Authentication required' });
        return;
      }

      // Verify participant
      const check = await query(
        'SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2 AND payment_status = $3',
        [gameId, socket.user.id, 'PAID']
      );

      if (!check.rows[0]) {
        socket.emit('error', { message: 'Not a paid participant' });
        return;
      }

      socket.join(`game:${gameId}`);

      if (!gameRooms.has(gameId)) {
        gameRooms.set(gameId, new Set());
      }
      gameRooms.get(gameId).add(socket.user.id);

      // Send current player count
      const playerCount = gameRooms.get(gameId).size;
      io.to(`game:${gameId}`).emit('player_count', { count: playerCount, gameId });

      logger.info(`User ${socket.user.id} joined game room ${gameId}`);
    });

    // Leave game room
    socket.on('leave_game', (gameId) => {
      socket.leave(`game:${gameId}`);
      if (gameRooms.has(gameId)) {
        gameRooms.get(gameId).delete(socket.user?.id);
        const count = gameRooms.get(gameId).size;
        io.to(`game:${gameId}`).emit('player_count', { count, gameId });
      }
    });

    // Ping for latency
    socket.on('ping', () => {
      socket.emit('pong', { timestamp: Date.now() });
    });

    // Tab visibility change (anti-cheat)
    socket.on('tab_hidden', async ({ gameId }) => {
      if (socket.user) {
        logger.warn(`Tab hidden during game ${gameId} by user ${socket.user.id}`);
        // Could flag the user, emit warning
        socket.emit('warning', { 
          message: 'Tab switching detected! This may affect your eligibility.' 
        });
      }
    });

    socket.on('disconnect', () => {
      logger.info(`Socket disconnected: ${socket.id}`);
      // Clean up from all game rooms
      gameRooms.forEach((players, gameId) => {
        if (socket.user && players.has(socket.user.id)) {
          players.delete(socket.user.id);
          io.to(`game:${gameId}`).emit('player_count', { count: players.size, gameId });
        }
      });
    });
  });

  // Broadcast live stats every 30 seconds
  setInterval(async () => {
    try {
      const stats = await query(`
        SELECT
          (SELECT COUNT(*) FROM users) as total_users,
          (SELECT COUNT(*) FROM games WHERE status = 'LIVE') as live_games,
          (SELECT COALESCE(SUM(total_winnings), 0) FROM users) as total_winnings_paid
      `);
      io.emit('live_stats', stats.rows[0]);
    } catch (err) {
      logger.error('Error broadcasting live stats', err);
    }
  }, 30000);
};

module.exports = { setupSocketHandlers };
