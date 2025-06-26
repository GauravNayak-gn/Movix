require('dotenv').config();
const express = require('express');
const axios = require('axios');
const https = require('https');
const path = require('path');
const { pool, setupDatabase } = require('./db');

const httpsAgent = new https.Agent({ keepAlive: true });

const app = express();
const PORT = process.env.PORT || 3000;

app.locals.genreMap = {};

const loadGenres = async () => {
    try {
        console.log('Fetching genre lists...');
        const [movieGenres, tvGenres] = await Promise.all([
            fetchFromTMDB('/genre/movie/list'),
            fetchFromTMDB('/genre/tv/list')
        ]);

        const genreMap = {};
        if (movieGenres && movieGenres.genres) {
            movieGenres.genres.forEach(genre => {
                genreMap[genre.id] = genre.name;
            });
        }
        if (tvGenres && tvGenres.genres) {
            tvGenres.genres.forEach(genre => {
                genreMap[genre.id] = genre.name;
            });
        }
        
        app.locals.genreMap = genreMap;
        console.log('Genre map loaded successfully.');
        
    } catch (error) {
        console.error('Failed to load genres:', error);
    }
};

// TMDB API Configuration
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_URL = 'https://image.tmdb.org/t/p/w500';
const TMDB_BACKDROP_URL = 'https://image.tmdb.org/t/p/w1280';

// Middleware
app.use(express.json()); // For parsing application/json
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/css', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/css')));
app.use('/js', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/js')));

// View Engine Setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Helper function to fetch from TMDB API
const fetchFromTMDB = async (endpoint, params = {}) => {
    try {
        const response = await axios.get(`${TMDB_BASE_URL}${endpoint}`, {
            params: { api_key: TMDB_API_KEY, ...params },
            httpsAgent: httpsAgent, // Add this line
        });
        return response.data;
    } catch (error) {
        console.error('Error fetching from TMDB:', error.response ? error.response.data : error.message);
        return null;
    }
};

// Helper function to get user list data (liked, watch later)
const getUserLists = async () => {
    const { rows } = await pool.query('SELECT movie_id, media_type, list_type FROM user_lists');
    const liked = new Set();
    const watchLater = new Set();
    rows.forEach(item => {
        const key = `${item.media_type}-${item.movie_id}`;
        if (item.list_type === 'liked') liked.add(key);
        if (item.list_type === 'watch_later') watchLater.add(key);
    });
    return { liked, watchLater };
};

// --- ROUTES ---

// Home Page
app.get('/', async (req, res) => {
    const [trending, popular, userLists] = await Promise.all([
        fetchFromTMDB('/trending/all/week'),
        fetchFromTMDB('/movie/popular'),
        getUserLists()
    ]);

    res.render('index', {
        title: 'Movix',
        trending: trending ? trending.results : [],
        popular: popular ? popular.results : [],
        heroMovie: trending && trending.results.length > 0 ? trending.results[0] : null,
        TMDB_IMAGE_URL,
        TMDB_BACKDROP_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
    });
});

// Explore Page (Movies or TV Shows)
app.get('/explore/:mediaType', async (req, res) => {
    const { mediaType } = req.params;
    const { sort_by = 'popularity.desc', with_genres, filter } = req.query;

    let results = [];
    const userLists = await getUserLists();
    let pageTitle = mediaType === 'movie' ? 'Explore Movies' : 'Explore TV Shows';

    if (filter === 'liked' || filter === 'watch_later') {
        pageTitle = filter === 'liked' ? 'My Liked List' : 'My Watch Later List';
        const listType = filter === 'liked' ? 'liked' : 'watch_later';
        const { rows } = await pool.query('SELECT movie_id, media_type FROM user_lists WHERE list_type = $1 ORDER BY created_at DESC', [listType]);
        
        // Fetch details for each item, but now we MUST preserve the original media_type
        const detailedItems = await Promise.all(
            rows.map(async (dbItem) => {
                const details = await fetchFromTMDB(`/${dbItem.media_type}/${dbItem.movie_id}`);
                if (details) {
                    // --- THE KEY FIX IS HERE ---
                    // The 'details' object from TMDB doesn't have media_type.
                    // We must add it back from our database result (dbItem).
                    details.media_type = dbItem.media_type;
                }
                return details;
            })
        );
        // Filter out any items that might have failed to fetch (e.g., deleted from TMDB)
        results = detailedItems.filter(item => item !== null);

    } else {
        const data = await fetchFromTMDB(`/discover/${mediaType}`, { sort_by, with_genres });
        results = data ? data.results : [];
    }

    res.render('explore', {
        title: pageTitle,
        mediaType,
        results,
        TMDB_IMAGE_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
        filter: filter, // Pass the filter to the template
    });
});


// Search Route
app.get('/search', async (req, res) => {
    const { query } = req.query;
    if (!query) {
        // If the search query is empty, just redirect to the homepage.
        return res.redirect('/');
    }

    const [data, userLists] = await Promise.all([
        fetchFromTMDB('/search/multi', { query }),
        getUserLists()
    ]);
    
    // Filter out people from search results, as we can't display them with movie cards.
    const results = data ? data.results.filter(item => item.media_type === 'movie' || item.media_type === 'tv') : [];
    
    // THE CRITICAL FIX IS HERE: We must provide `filter: null` so the explore.ejs template
    // has the variable it needs to render the infinite scroll trigger correctly.
    res.render('explore', {
        title: `Search results for "${query}"`,
        mediaType: 'search',
        results,
        TMDB_IMAGE_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
        filter: null // This ensures the 'filter' variable is always defined.
    });
});

// Details Page
app.get('/details/:mediaType/:id', async (req, res) => {
    const { mediaType, id } = req.params;
    const [details, userLists] = await Promise.all([
        fetchFromTMDB(`/${mediaType}/${id}`, { append_to_response: 'videos,credits' }),
        getUserLists()
    ]);
    
    if (!details) return res.status(404).send('Movie or TV Show not found.');

    const uniqueKey = `${mediaType}-${id}`;

    res.render('details', {
        title: details.title || details.name,
        details,
        mediaType,
        TMDB_IMAGE_URL,
        TMDB_BACKDROP_URL,
        isLiked: userLists.liked.has(uniqueKey),
        isWatchLater: userLists.watchLater.has(uniqueKey),
    });
});

// API Endpoint to toggle list items
app.post('/list/toggle', async (req, res) => {
    const { movieId, mediaType, listType } = req.body;
    
    // --- Step 1: Log incoming data for debugging ---
    console.log(`[Toggle Action] Received: movieId=${movieId}, mediaType=${mediaType}, listType=${listType}`);

    if (!movieId || !mediaType || !listType) {
        console.error('[Toggle Error] Missing parameters.');
        return res.status(400).json({ success: false, message: 'Missing parameters.' });
    }

    // --- Step 2: Ensure movieId is an integer ---
    // This is crucial for matching the 'INT' type in PostgreSQL.
    const parsedMovieId = parseInt(movieId, 10);
    if (isNaN(parsedMovieId)) {
        console.error('[Toggle Error] Invalid movieId.');
        return res.status(400).json({ success: false, message: 'Invalid movie ID.' });
    }

    try {
        // --- Step 3: Check if the item already exists in the list ---
        const existing = await pool.query(
            'SELECT id FROM user_lists WHERE movie_id = $1 AND media_type = $2 AND list_type = $3',
            [parsedMovieId, mediaType, listType]
        );

        if (existing.rows.length > 0) {
            // --- Step 4: If it exists, REMOVE it ---
            const itemId = existing.rows[0].id;
            console.log(`[Toggle Action] Item found with ID ${itemId}. Removing...`);
            await pool.query('DELETE FROM user_lists WHERE id = $1', [itemId]);
            console.log(`[Toggle Action] Successfully removed.`);
            res.json({ success: true, action: 'removed' });

        } else {
            // --- Step 5: If it does not exist, ADD it ---
            console.log(`[Toggle Action] Item not found. Adding...`);
            await pool.query(
                'INSERT INTO user_lists (movie_id, media_type, list_type) VALUES ($1, $2, $3)',
                [parsedMovieId, mediaType, listType]
            );
            console.log(`[Toggle Action] Successfully added.`);
            res.json({ success: true, action: 'added' });
        }
    } catch (error) {
        // --- Step 6: Catch any database errors ---
        console.error('[Toggle Error] Database operation failed:', error);
        res.status(500).json({ success: false, message: 'Database error.', error: error.message });
    }
});

// Add this new route to server.js

// API ENDPOINT FOR INFINITE SCROLL
app.get('/api/load-more', async (req, res) => {
    const { endpoint, page = 1, query } = req.query;

    if (!endpoint) {
        return res.status(400).json({ success: false, message: 'Endpoint is required.' });
    }

    let data;
    if (endpoint === 'search') {
        data = await fetchFromTMDB('/search/multi', { query, page });
    } else {
        data = await fetchFromTMDB(`/${endpoint}`, { page });
    }

    if (!data || !data.results || data.results.length === 0) {
        return res.json({ success: true, html: '', hasMore: false });
    }

    const results = endpoint === 'search'
        ? data.results.filter(item => item.media_type === 'movie' || item.media_type === 'tv')
        : data.results;

    const userLists = await getUserLists();

    const renderPromises = results.map(item => {
        return new Promise((resolve, reject) => {
            const itemMediaType = item.media_type || (endpoint.includes('movie') ? 'movie' : 'tv');
            
            // THE CRITICAL FIX IS HERE:
            req.app.render('partials/movie_card', {
                item: item,
                mediaType: itemMediaType,
                TMDB_IMAGE_URL,
                likedIds: userLists.liked,
                watchLaterIds: userLists.watchLater,
                genreMap: req.app.locals.genreMap, // Pass the genre map from app.locals
            }, (err, html) => {
                if (err) return reject(err);
                resolve(html);
            });
        });
    });

    try {
        const htmlSnippets = await Promise.all(renderPromises);
        res.json({
            success: true,
            html: htmlSnippets.join(''),
            hasMore: data.page < data.total_pages,
        });
    } catch (error) {
        console.error('Error rendering partials:', error);
        res.status(500).json({ success: false, message: 'Error rendering movie cards.' });
    }
});


// Start Server
app.listen(PORT, async () => {
    await setupDatabase();
    await loadGenres();
    console.log(`Server is running on http://localhost:${PORT}`);
});