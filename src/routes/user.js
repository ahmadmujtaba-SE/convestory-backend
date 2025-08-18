// src/routes/user.js
import express from 'express';
import * as auth from '../controllers/user.js';
import requireAuth from '../middleware/auth.js';

const router = express.Router();

// Public
router.post('/register', auth.register);
router.post('/verify-signup-otp', auth.verifySignupOtp);
router.post('/login', auth.login);
router.post('/verify-login-otp', auth.verifyLoginOtp);
router.post('/forgot', auth.forgotPassword);
router.post('/reset', auth.resetPassword);
router.post('/refresh', auth.refresh);

// Protected
router.get('/me', requireAuth, auth.me);
router.post('/2fa/toggle', requireAuth, auth.toggle2FA);
router.post('/change-password/request-otp', requireAuth, auth.requestChangePasswordOtp);
router.post('/change-password', requireAuth, auth.changePassword);

// API key
router.post('/api-key/generate', requireAuth, auth.generateApiKey);
router.post('/api-key/revoke', requireAuth, auth.revokeApiKey);

export default router;
