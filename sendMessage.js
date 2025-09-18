// api/sendMessage.ts
import type { NextApiRequest, NextApiResponse } from 'next'; // Types for Vercel environment
import * as admin from 'firebase-admin';

// --- Firebase Admin SDK Initialization ---
// IMPORTANT: Set these environment variables in your hosting provider's settings (e.g., Vercel).
// - FIREBASE_PROJECT_ID
// - FIREBASE_CLIENT_EMAIL
// - FIREBASE_PRIVATE_KEY
try {
  if (!admin.apps.length) {
    // Vercel/Netlify automatically handle newlines, but some environments might need this replace.
    const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey,
      }),
    });
  }
} catch (error: any) {
  console.error('Firebase Admin initialization error:', error.message);
}

const db = admin.firestore();

// --- Main Serverless Function Handler ---
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // --- Security & CORS ---
  // Allow requests from your frontend. Replace '*' with your specific frontend URL in production.
  res.setHeader('Access-Control-Allow-Origin', '*'); 
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  // Handle preflight OPTIONS request for CORS
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Ensure only POST requests are processed
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // --- Input Validation ---
  const { usernames, message } = req.body;

  if (!usernames || !Array.isArray(usernames) || !message || typeof message !== 'string') {
    return res.status(400).json({ error: 'Invalid input. "usernames" (array) and "message" (string) are required.' });
  }
  
  if (usernames.length === 0) {
     return res.status(200).json({ successful: [], failed: [], message: "No usernames to process." });
  }

  // --- Core Logic ---
  const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  if (!TELEGRAM_BOT_TOKEN) {
    console.error('CRITICAL: TELEGRAM_BOT_TOKEN is not set in environment variables.');
    return res.status(500).json({ error: 'Server configuration error.' });
  }

  const results = {
    successful: [] as string[],
    failed: [] as { username: string; reason: string }[],
  };

  const usersRef = db.collection('users');

  // Process all usernames concurrently for better performance
  await Promise.all(
    usernames.map(async (username: string) => {
      try {
        // Firestore usernames are stored without the '@' symbol
        const cleanUsername = username.startsWith('@') ? username.substring(1) : username;
        
        const snapshot = await usersRef.where('telegramUsername', '==', cleanUsername).limit(1).get();

        if (snapshot.empty) {
          results.failed.push({ username, reason: 'User not found in the app database.' });
          return;
        }

        const userDoc = snapshot.docs[0].data();
        
        // Check if the user has a chat_id (meaning they've started the bot)
        if (!userDoc.telegramChatId) {
          results.failed.push({ username, reason: 'User has not started the bot (no chat_id available).' });
          return;
        }

        const telegramApiUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
        
        const response = await fetch(telegramApiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: userDoc.telegramChatId,
            text: message,
          }),
        });

        const jsonResponse = await response.json();

        if (!response.ok || !jsonResponse.ok) {
          throw new Error(jsonResponse.description || `Telegram API error: ${response.status}`);
        }
        
        results.successful.push(username);

      } catch (error) {
        console.error(`Failed to send message to ${username}:`, error);
        results.failed.push({ username, reason: (error as Error).message });
      }
    }),
  );
  
  // --- Final Response ---
  return res.status(200).json(results);
}
