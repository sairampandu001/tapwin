const express = require('express');
const router = express.Router();
const { query } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { body, validationResult } = require('express-validator');

// GET /api/wallet/balance
router.get('/balance', authenticate, async (req, res) => {
  const result = await query(
    'SELECT wallet_balance FROM users WHERE id = $1',
    [req.user.id]
  );
  res.json({ balance: result.rows[0].wallet_balance });
});

// GET /api/wallet/transactions
router.get('/transactions', authenticate, async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const offset = (page - 1) * limit;

  const result = await query(`
    SELECT id, type, amount, status, note, created_at
    FROM transactions
    WHERE user_id = $1
    ORDER BY created_at DESC
    LIMIT $2 OFFSET $3
  `, [req.user.id, limit, offset]);

  const count = await query('SELECT COUNT(*) FROM transactions WHERE user_id = $1', [req.user.id]);

  res.json({
    transactions: result.rows,
    total: parseInt(count.rows[0].count),
    page: parseInt(page),
    pages: Math.ceil(count.rows[0].count / limit)
  });
});

// POST /api/wallet/withdraw - Mock withdrawal
router.post('/withdraw', authenticate, [
  body('amount').isFloat({ min: 100 }).withMessage('Minimum withdrawal is ₹100'),
  body('upi_id').matches(/^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/).withMessage('Invalid UPI ID')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { amount, upi_id } = req.body;
  const userId = req.user.id;

  // Check balance
  const userResult = await query(
    'SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE',
    [userId]
  );

  if (parseFloat(userResult.rows[0].wallet_balance) < parseFloat(amount)) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }

  // Deduct balance
  await query(
    'UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2',
    [amount, userId]
  );

  // Record transaction
  await query(
    'INSERT INTO transactions (user_id, type, amount, status, note) VALUES ($1, $2, $3, $4, $5)',
    [userId, 'WITHDRAWAL', amount, 'SUCCESS', `Withdrawal to UPI: ${upi_id}`]
  );

  res.json({ 
    success: true, 
    message: `₹${amount} withdrawal initiated to ${upi_id}. Will credit within 24 hours.`
  });
});

module.exports = router;
