// src/routes/index.js
import express from 'express';
import userRoutes from './user.js'; // since this file is in /routes, use ./user.js

const router = express.Router();

// mount feature routers
router.use('/auth', userRoutes);

export default router;
