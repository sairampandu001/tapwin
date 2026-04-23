const express = require('express');
const router = express.Router();
const { query, withTransaction } = require('../config/db');
const { authenticate } = require('../middleware/auth');

// GET /api/games - List active games
router.get('/', async (req, res) => {
  const result = await query(`
    SELECT g.*, 
      COUNT(gp.id) as participant_count,
      u.name as created_by_name
    FROM games g
    LEFT JOIN game_participants gp ON g.id = gp.game_id AND gp.payment_status = 'PAID'
    LEFT JOIN users u ON g.created_by = u.id
    WHERE g.status IN ('WAITING', 'PAYMENT', 'LIVE')
    GROUP BY g.id, u.name
    ORDER BY g.created_at DESC
  `);
  res.json(result.rows);
});

// GET /api/games/live-stats - Live platform stats
router.get('/live-stats', async (req, res) => {
  const stats = await query(`
    SELECT
      (SELECT COUNT(*) FROM users) as total_users,
      (SELECT COUNT(*) FROM games WHERE status = 'LIVE') as live_games,
      (SELECT COALESCE(SUM(total_winnings), 0) FROM users) as total_winnings_paid,
      (SELECT COUNT(*) FROM game_participants WHERE payment_status = 'PAID' 
        AND joined_at > NOW() - INTERVAL '24 hours') as players_today
  `);
  res.json(stats.rows[0]);
});

// GET /api/games/:id - Game details
router.get('/:id', async (req, res) => {
  const result = await query(`
    SELECT g.*,
      COUNT(gp.id) as participant_count
    FROM games g
    LEFT JOIN game_participants gp ON g.id = gp.game_id AND gp.payment_status = 'PAID'
    WHERE g.id = $1
    GROUP BY g.id
  `, [req.params.id]);

  if (!result.rows[0]) {
    return res.status(404).json({ error: 'Game not found' });
  }
  res.json(result.rows[0]);
});

// POST /api/games/:id/join - Join a game (requires payment)
router.post('/:id/join', authenticate, async (req, res) => {
  const gameId = req.params.id;
  const userId = req.user.id;

  await withTransaction(async (client) => {
    // Lock the game row
    const gameResult = await client.query(
      'SELECT * FROM games WHERE id = $1 FOR UPDATE',
      [gameId]
    );

    const game = gameResult.rows[0];
    if (!game) throw Object.assign(new Error('Game not found'), { status: 404 });
    if (!['WAITING', 'PAYMENT'].includes(game.status)) {
      throw Object.assign(new Error('Game is not accepting players'), { status: 400 });
    }
    if (game.current_players >= game.max_players) {
      throw Object.assign(new Error('Game is full'), { status: 400 });
    }

    // Check if already joined
    const existing = await client.query(
      'SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2',
      [gameId, userId]
    );
    if (existing.rows[0]) {
      throw Object.assign(new Error('Already joined this game'), { status: 400 });
    }

    // Check wallet balance
    const userResult = await client.query(
      'SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );
    const user = userResult.rows[0];
    if (Number(user.wallet_balance) < Number(game.entry_fee)) {
      throw Object.assign(new Error('Insufficient wallet balance'), { status: 400 });
    }

    // Deduct entry fee
    await client.query(
      'UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2',
      [game.entry_fee, userId]
    );

    // Add to prize pool
    const netFee = game.entry_fee * (1 - game.platform_fee_percent / 100);
    await client.query(
      'UPDATE games SET prize_pool = prize_pool + $1, current_players = current_players + 1 WHERE id = $2',
      [netFee, gameId]
    );

    // Create participant record
    await client.query(
      'INSERT INTO game_participants (game_id, user_id, payment_status) VALUES ($1, $2, $3)',
      [gameId, userId, 'PAID']
    );

    // Record transaction
    await client.query(
      'INSERT INTO transactions (user_id, type, amount, status, reference_id, note) VALUES ($1, $2, $3, $4, $5, $6)',
      [userId, 'GAME_ENTRY', game.entry_fee, 'SUCCESS', gameId, `Entry fee for game ${game.title}`]
    );

    res.json({ 
      success: true, 
      message: 'Successfully joined game',
      entry_fee: game.entry_fee 
    });
  });
});

// GET /api/games/:id/leaderboard
router.get('/:id/leaderboard', async (req, res) => {
  const result = await query(`
    SELECT 
      gp.rank,
      gp.score,
      gp.time_taken,
      gp.winnings,
      u.name,
      u.phone
    FROM game_participants gp
    JOIN users u ON gp.user_id = u.id
    WHERE gp.game_id = $1 AND gp.payment_status = 'PAID'
    ORDER BY gp.rank ASC NULLS LAST, gp.score DESC, gp.time_taken ASC
    LIMIT 100
  `, [req.params.id]);

  res.json(result.rows);
});

// GET /api/games/:id/my-result
router.get('/:id/my-result', authenticate, async (req, res) => {
  const participantResult = await query(`
    SELECT gp.*, g.title, g.prize_pool, g.entry_fee,
      (SELECT COUNT(*) FROM game_participants WHERE game_id = $1 AND payment_status = 'PAID') as total_players
    FROM game_participants gp
    JOIN games g ON gp.game_id = g.id
    WHERE gp.game_id = $1 AND gp.user_id = $2
  `, [req.params.id, req.user.id]);

  if (!participantResult.rows[0]) {
    return res.status(404).json({ error: 'Not a participant' });
  }

  const submissionsResult = await query(`
    SELECT s.*, q.question_text, q.correct_option
    FROM submissions s
    JOIN questions q ON s.question_id = q.id
    WHERE s.game_id = $1 AND s.user_id = $2
  `, [req.params.id, req.user.id]);

  res.json({
    participant: participantResult.rows[0],
    submissions: submissionsResult.rows
  });
});

module.exports = router;
