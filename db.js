const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Function to create the necessary table if it doesn't exist
const setupDatabase = async () => {
  const client = await pool.connect();
  try {
    // This is your existing table for liked/watch later lists
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_lists (
        id SERIAL PRIMARY KEY,
        movie_id INT NOT NULL,
        media_type VARCHAR(10) NOT NULL,
        list_type VARCHAR(20) NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (movie_id, media_type, list_type)
      );
    `);

    // --- ADD THIS NEW TABLE FOR REVIEWS ---
    await client.query(`
      CREATE TABLE IF NOT EXISTS reviews (
        id SERIAL PRIMARY KEY,
        movie_id INT NOT NULL,
        media_type VARCHAR(10) NOT NULL,
        author_name VARCHAR(100) NOT NULL,
        rating SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 10),
        review_text TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    
    console.log('Database tables are ready.');
  } catch (err) {
    console.error('Error setting up the database:', err);
  } finally {
    client.release();
  }
};

module.exports = {
  pool,
  setupDatabase,
};