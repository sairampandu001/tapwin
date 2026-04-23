const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { query } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { body, validationResult } = require('express-validator');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// POST /api/payment/create-order - Create Razorpay order for wallet deposit
router.post('/create-order', authenticate, [
  body('amount').isInt({ min: 50, max: 50000 }).withMessage('Amount must be between ₹50 and ₹50,000')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { amount } = req.body;
  const amountInPaise = amount * 100;

  const order = await razorpay.orders.create({
    amount: amountInPaise,
    currency: 'INR',
    receipt: `wallet_${req.user.id}_${Date.now()}`,
    notes: {
      userId: req.user.id,
      purpose: 'wallet_deposit'
    }
  });

  // Store pending transaction
  await query(
    'INSERT INTO transactions (user_id, type, amount, status, razorpay_order_id, note) VALUES ($1, $2, $3, $4, $5, $6)',
    [req.user.id, 'DEPOSIT', amount, 'PENDING', order.id, 'Wallet deposit via Razorpay']
  );

  res.json({
    orderId: order.id,
    amount: amountInPaise,
    currency: 'INR',
    key: process.env.RAZORPAY_KEY_ID
  });
});

// POST /api/payment/verify - Verify payment and credit wallet
router.post('/verify', authenticate, [
  body('razorpay_order_id').notEmpty(),
  body('razorpay_payment_id').notEmpty(),
  body('razorpay_signature').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  // Verify signature
  const expectedSignature = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  if (expectedSignature !== razorpay_signature) {
    return res.status(400).json({ error: 'Invalid payment signature' });
  }

  // Find and update transaction
  const transResult = await query(
    'SELECT * FROM transactions WHERE razorpay_order_id = $1 AND user_id = $2 AND status = $3',
    [razorpay_order_id, req.user.id, 'PENDING']
  );

  if (!transResult.rows[0]) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  const transaction = transResult.rows[0];

  // Update transaction
  await query(
    'UPDATE transactions SET status = $1, razorpay_payment_id = $2, razorpay_signature = $3, updated_at = NOW() WHERE id = $4',
    ['SUCCESS', razorpay_payment_id, razorpay_signature, transaction.id]
  );

  // Credit wallet
  await query(
    'UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2',
    [transaction.amount, req.user.id]
  );

  // Get updated balance
  const userResult = await query('SELECT wallet_balance FROM users WHERE id = $1', [req.user.id]);

  res.json({
    success: true,
    message: `₹${transaction.amount} added to wallet`,
    new_balance: userResult.rows[0].wallet_balance
  });
});

module.exports = router;
