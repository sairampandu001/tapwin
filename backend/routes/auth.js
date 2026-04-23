const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../config/db');
const { authenticate } = require('../middleware/auth');

// Generate JWT
const generateToken = (userId) => {
  return jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '30d' });
};

// Generate 6-digit OTP
const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

// Send OTP (mock - integrate with SMS provider in production)
const sendOTP = async (phone, otp) => {
  console.log(`📱 OTP for ${phone}: ${otp}`);
  // In production: integrate with Twilio, MSG91, or TextLocal
  return true;
};

// POST /api/auth/send-otp
router.post('/send-otp', [
  body('phone').matches(/^[6-9]\d{9}$/).withMessage('Invalid Indian phone number')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { phone } = req.body;
  const otp = generateOTP();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 mins

  // Delete old OTPs
  await query('DELETE FROM otps WHERE phone = $1', [phone]);

  // Store new OTP (in production, hash it)
  await query(
    'INSERT INTO otps (phone, otp, expires_at) VALUES ($1, $2, $3)',
    [phone, otp, expiresAt]
  );

  await sendOTP(phone, otp);

  res.json({ 
    message: 'OTP sent successfully',
    // Remove this in production!
    debug_otp: process.env.NODE_ENV !== 'production' ? otp : undefined
  });
});

// POST /api/auth/verify-otp
router.post('/verify-otp', [
  body('phone').matches(/^[6-9]\d{9}$/).withMessage('Invalid phone number'),
  body('otp').isLength({ min: 6, max: 6 }).isNumeric().withMessage('Invalid OTP'),
  body('name').optional().trim().isLength({ min: 2, max: 100 })
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { phone, otp, name } = req.body;

  // Verify OTP
  const otpResult = await query(
    'SELECT * FROM otps WHERE phone = $1 AND otp = $2 AND verified = FALSE AND expires_at > NOW()',
    [phone, otp]
  );

  if (!otpResult.rows[0]) {
    return res.status(400).json({ error: 'Invalid or expired OTP' });
  }

  // Mark OTP as verified
  await query('UPDATE otps SET verified = TRUE WHERE id = $1', [otpResult.rows[0].id]);

  // Find or create user
  let userResult = await query('SELECT * FROM users WHERE phone = $1', [phone]);
  let user = userResult.rows[0];
  let isNewUser = false;

  if (!user) {
    const insertResult = await query(
      'INSERT INTO users (phone, name) VALUES ($1, $2) RETURNING *',
      [phone, name || `Player${phone.slice(-4)}`]
    );
    user = insertResult.rows[0];
    isNewUser = true;
  } else if (name && !user.name) {
    await query('UPDATE users SET name = $1 WHERE id = $2', [name, user.id]);
    user.name = name;
  }

  const token = generateToken(user.id);

  res.json({
    token,
    user: {
      id: user.id,
      phone: user.phone,
      name: user.name,
      wallet_balance: user.wallet_balance,
      is_admin: user.is_admin,
      total_games: user.total_games,
      total_wins: user.total_wins
    },
    isNewUser
  });
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  const result = await query(
    'SELECT id, phone, name, email, wallet_balance, total_games, total_wins, total_winnings, is_admin, kyc_verified, created_at FROM users WHERE id = $1',
    [req.user.id]
  );
  res.json(result.rows[0]);
});

// PUT /api/auth/profile
router.put('/profile', authenticate, [
  body('name').optional().trim().isLength({ min: 2, max: 100 }),
  body('email').optional().isEmail().normalizeEmail()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { name, email } = req.body;
  const updates = [];
  const values = [];
  let paramCount = 1;

  if (name) { updates.push(`name = $${paramCount++}`); values.push(name); }
  if (email) { updates.push(`email = $${paramCount++}`); values.push(email); }

  if (updates.length === 0) {
    return res.status(400).json({ error: 'Nothing to update' });
  }

  values.push(req.user.id);
  const result = await query(
    `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramCount} RETURNING id, phone, name, email, wallet_balance`,
    values
  );

  res.json(result.rows[0]);
});

module.exports = router;
