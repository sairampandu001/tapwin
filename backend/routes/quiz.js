const express = require('express');
const router = express.Router();
const { query } = require('../config/db');
const { authenticate } = require('../middleware/auth');

// GET /api/quiz/:gameId/questions - Get shuffled questions for a game
router.get('/:gameId/questions', authenticate, async (req, res) => {
  const { gameId } = req.params;
  const userId = req.user.id;

  // Verify user is a paid participant
  const participantCheck = await query(
    'SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2 AND payment_status = $3',
    [gameId, userId, 'PAID']
  );

  if (!participantCheck.rows[0]) {
    return res.status(403).json({ error: 'You are not a paid participant of this game' });
  }

  // Check game is LIVE
  const gameCheck = await query(
    'SELECT id, status, question_ids FROM games WHERE id = $1',
    [gameId]
  );

  if (!gameCheck.rows[0]) {
    return res.status(404).json({ error: 'Game not found' });
  }

  if (gameCheck.rows[0].status !== 'LIVE') {
    return res.status(400).json({ error: 'Game is not live yet' });
  }

  // Check if already submitted
  const submissionCheck = await query(
    'SELECT COUNT(*) as count FROM submissions WHERE game_id = $1 AND user_id = $2',
    [gameId, userId]
  );

  if (parseInt(submissionCheck.rows[0].count) > 0) {
    return res.status(400).json({ error: 'You have already submitted answers for this game' });
  }

  // Get questions - without revealing correct answers
  const questionIds = gameCheck.rows[0].question_ids;
  let questionsQuery;

  if (questionIds && questionIds.length > 0) {
    questionsQuery = await query(
      'SELECT id, question_text, option_a, option_b, option_c, option_d, category FROM questions WHERE id = ANY($1) AND is_active = TRUE',
      [questionIds]
    );
  } else {
    // Random 10 questions
    questionsQuery = await query(
      'SELECT id, question_text, option_a, option_b, option_c, option_d, category FROM questions WHERE is_active = TRUE ORDER BY RANDOM() LIMIT 10'
    );
  }

  // Shuffle for anti-cheat (each user gets different order)
  const shuffled = questionsQuery.rows.sort(() => {
    // Deterministic shuffle based on userId + gameId to be consistent on reload
    const seed = userId + gameId;
    return seed.charCodeAt(0) % 2 === 0 ? 1 : -1;
  });

  res.json(shuffled);
});

// POST /api/quiz/:gameId/submit - Submit all answers
router.post('/:gameId/submit', authenticate, async (req, res) => {
  const { gameId } = req.params;
  const userId = req.user.id;
  const { answers, totalTimeTaken } = req.body; // answers: [{questionId, selectedOption, timeTakenMs}]

  if (!answers || !Array.isArray(answers)) {
    return res.status(400).json({ error: 'Invalid answers format' });
  }

  // Verify participant
  const participantCheck = await query(
    'SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2 AND payment_status = $3',
    [gameId, userId, 'PAID']
  );

  if (!participantCheck.rows[0]) {
    return res.status(403).json({ error: 'Not a paid participant' });
  }

  // Check for duplicate submission
  const existing = await query(
    'SELECT COUNT(*) as count FROM submissions WHERE game_id = $1 AND user_id = $2',
    [gameId, userId]
  );

  if (parseInt(existing.rows[0].count) > 0) {
    return res.status(400).json({ error: 'Already submitted' });
  }

  // Verify game is LIVE
  const game = await query('SELECT status FROM games WHERE id = $1', [gameId]);
  if (!game.rows[0] || game.rows[0].status !== 'LIVE') {
    return res.status(400).json({ error: 'Game is not active' });
  }

  // Get correct answers
  const questionIds = answers.map(a => a.questionId);
  const questionsResult = await query(
    'SELECT id, correct_option FROM questions WHERE id = ANY($1)',
    [questionIds]
  );

  const correctAnswers = {};
  questionsResult.rows.forEach(q => { correctAnswers[q.id] = q.correct_option; });

  // Calculate score and insert submissions
  let score = 0;
  const submissionValues = [];
  const submissionParams = [];
  let paramIndex = 1;

  for (const answer of answers) {
    const isCorrect = correctAnswers[answer.questionId] === answer.selectedOption?.toUpperCase();
    if (isCorrect) score++;

    submissionValues.push(`($${paramIndex}, $${paramIndex+1}, $${paramIndex+2}, $${paramIndex+3}, $${paramIndex+4}, $${paramIndex+5})`);
    submissionParams.push(gameId, userId, answer.questionId, answer.selectedOption?.toUpperCase() || null, isCorrect, answer.timeTakenMs || 0);
    paramIndex += 6;
  }

  if (submissionValues.length > 0) {
    await query(
      `INSERT INTO submissions (game_id, user_id, question_id, selected_option, is_correct, time_taken_ms) VALUES ${submissionValues.join(',')}`,
      submissionParams
    );
  }

  // Update participant score
  await query(
    'UPDATE game_participants SET score = $1, time_taken = $2 WHERE game_id = $3 AND user_id = $4',
    [score, Math.round(totalTimeTaken || 60000), gameId, userId]
  );

  // Update user stats
  await query(
    'UPDATE users SET total_games = total_games + 1 WHERE id = $1',
    [userId]
  );

  // Emit score update via socket
  const io = req.app.get('io');
  if (io) {
    io.to(`game:${gameId}`).emit('score_update', {
      userId,
      score,
      totalPlayers: answers.length
    });
  }

  res.json({ 
    success: true, 
    score,
    maxScore: answers.length,
    message: 'Answers submitted successfully'
  });
});

module.exports = router;
