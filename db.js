const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Function to create the necessary table if it doesn't exist
const setupDatabase = async () => {
  const client = await pool.connect();
  try {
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
    console.log('Database table "user_lists" is ready.');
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