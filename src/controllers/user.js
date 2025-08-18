// controllers/auth.controller.js (ESM)
import crypto from 'crypto';
import User from '../models/user.js';
import generateOtp from '../utils/otp.js';
import { signTokens, verifyRefresh } from '../utils/jwt.js';
import extractClientInfo from '../utils/auth.js';
import sendOtpEmail from '../utils/send-otp-email.js';

const publicUser = (u) => ({
  id: u._id,
  email: u.email,
  firstName: u.firstName,
  lastName: u.lastName,
  businessName: u.businessName,
  role: u.role,
  emailVerified: u.emailVerified,
  twoFactorEnabled: u.twoFactorEnabled,
  apiKeyLast4: u.apiKeyLast4,
  subscription: u.subscription,
  profile: u.profile,
  settings: u.settings,
  lastLoginAt: u.lastLoginAt,
});

// ----- auth handlers (define first, export later) -----

const register = async (req, res) => {
  try {
    const { email, password, firstName, lastName, businessName, country, phone, role } = req.body;

    const exists = await User.findOne({ email });
    if (exists) return res.status(409).json({ message: 'Email already registered' });

    const user = await User.create({ email, password, firstName, lastName, businessName, country, phone, role });

    const otp = generateOtp();
    await user.setOtp({ code: otp, purpose: 'signup' });
    await user.save();

    await sendOtpEmail({ to: email, subject: 'Verify your email', otp, purpose: 'signup' });
    res.status(201).json({ message: 'Signup successful. Please verify OTP sent to email.' });
  } catch (e) {
    res.status(400).json({ message: e.message });
  }
};

const verifySignupOtp = async (req, res) => {
  const { email, otp } = req.body;
  const user = await User.findOne({ email });
  if (!user) return res.status(404).json({ message: 'User not found' });

  const ok = await user.verifyOtp(otp, 'signup');
  if (!ok) return res.status(400).json({ message: 'Invalid or expired OTP' });

  user.emailVerified = true;
  await user.save();

  const tokens = signTokens(user);
  res.json({ user: publicUser(user), ...tokens });
};

const login = async (req, res) => {
  const { email, password } = req.body;
  console.log(email,password)
  const { ip, userAgent } = extractClientInfo(req);

  const user = await User.findOne({ email }).select('+password');
  if (!user || !user.isActive) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  const ok = await user.comparePassword(password);
  if (!ok) {
    await User.updateOne(
      { _id: user._id },
      { $push: { loginHistory: { ip, userAgent, status: 'failure' } } }
    );
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  if (!user.emailVerified) {
    const otp = generateOtp();
    await user.setOtp({ code: otp, purpose: 'signup' });
    await user.save();
    await sendOtpEmail({ to: user.email, subject: 'Verify your email', otp, purpose: 'signup' });
    return res.status(403).json({ message: 'Please verify your email. OTP resent.' });
  }

  if (user.twoFactorEnabled) {
    const otp = generateOtp();
    await user.setOtp({ code: otp, purpose: 'login' });
    await user.save();
    await sendOtpEmail({ to: user.email, subject: 'Your login code', otp, purpose: 'login' });
    return res.status(200).json({ message: '2FA required. Check your email for OTP.', twoFactor: true });
  }

  user.lastLoginAt = new Date();
  user.loginHistory.push({ ip, userAgent, status: 'success' });
  await user.save();

  const tokens = signTokens(user);
  res.json({ user: publicUser(user), ...tokens });
};

const verifyLoginOtp = async (req, res) => {
  const { email, otp } = req.body;
  console.log(email,otp)
  const { ip, userAgent } = extractClientInfo(req);

  const user = await User.findOne({ email });
  if (!user) return res.status(404).json({ message: 'User not found' });

  const ok = await user.verifyOtp(otp, 'login');
  if (!ok) return res.status(400).json({ message: 'Invalid or expired OTP' });

  user.lastLoginAt = new Date();
  user.loginHistory.push({ ip, userAgent, status: 'success' });
  await user.save();

  const tokens = signTokens(user);
  res.json({ user: publicUser(user), ...tokens });
};

const toggle2FA = async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  user.twoFactorEnabled = !user.twoFactorEnabled;
  await user.save();
  res.json({ twoFactorEnabled: user.twoFactorEnabled });
};

const forgotPassword = async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email });
  if (user) {
    const otp = generateOtp();
    await user.setOtp({ code: otp, purpose: 'forgot' });
    await user.save();
    await sendOtpEmail({ to: email, subject: 'Password reset code', otp, purpose: 'forgot' });
  }
  res.json({ message: 'If the email exists, an OTP has been sent.' });
};

const resetPassword = async (req, res) => {
  const { email, otp, newPassword } = req.body;
  const user = await User.findOne({ email }).select('+passwordHistory');
  if (!user) return res.status(404).json({ message: 'User not found' });

  const ok = await user.verifyOtp(otp, 'forgot');
  if (!ok) return res.status(400).json({ message: 'Invalid or expired OTP' });

  user.password = newPassword;
  await user.save();
  res.json({ message: 'Password updated. You can now log in.' });
};

const requestChangePasswordOtp = async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  const otp = generateOtp();
  await user.setOtp({ code: otp, purpose: 'change_password' });
  await user.save();
  await sendOtpEmail({ to: user.email, subject: 'Confirm password change', otp, purpose: 'change_password' });
  res.json({ message: 'OTP sent to your email.' });
};

const changePassword = async (req, res) => {
  const { oldPassword, newPassword, otp } = req.body;
  const user = await User.findById(req.userId).select('+password +passwordHistory');
  if (!user) return res.status(404).json({ message: 'User not found' });

  const ok = await user.comparePassword(oldPassword);
  if (!ok) return res.status(400).json({ message: 'Old password incorrect' });

  const otpOk = await user.verifyOtp(otp, 'change_password');
  if (!otpOk) return res.status(400).json({ message: 'Invalid or expired OTP' });

  user.password = newPassword;
  await user.save();
  res.json({ message: 'Password changed successfully.' });
};

const refresh = async (req, res) => {
  const { refreshToken } = req.body;
  try {
    const payload = verifyRefresh(refreshToken);
    const user = await User.findById(payload.sub);
    if (!user || !user.isActive) return res.status(401).json({ message: 'Invalid token' });
    const tokens = signTokens(user);
    res.json(tokens);
  } catch {
    res.status(401).json({ message: 'Invalid token' });
  }
};

const me = async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  res.json({ user: publicUser(user) });
};

const generateApiKey = async (req, res) => {
  const user = await User.findById(req.userId).select('+apiKeyHash');
  if (!user) return res.status(404).json({ message: 'User not found' });
  const rawKey = 'ck_' + crypto.randomBytes(24).toString('hex');
  await user.setApiKey(rawKey);
  await user.save();
  res.json({ apiKey: rawKey, last4: rawKey.slice(-4) });
};

const revokeApiKey = async (req, res) => {
  const user = await User.findById(req.userId).select('+apiKeyHash');
  if (!user) return res.status(404).json({ message: 'User not found' });
  user.apiKeyHash = undefined;
  user.apiKeyLast4 = undefined;
  await user.save();
  res.json({ message: 'API key revoked.' });
};

// ----- ESM exports -----
export {
  register,
  verifySignupOtp,
  login,
  verifyLoginOtp,
  toggle2FA,
  forgotPassword,
  resetPassword,
  requestChangePasswordOtp,
  changePassword,
  refresh,
  me,
  generateApiKey,
  revokeApiKey,
};
