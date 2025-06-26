require('dotenv').config();
const express = require('express');
const axios = require('axios');
const https = require('https');
const path = require('path');
const { pool, setupDatabase } = require('./db');

const httpsAgent = new https.Agent({ keepAlive: true });

const app = express();
const PORT = process.env.PORT || 3000;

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
        const { rows } = await pool.query('SELECT movie_id, media_type FROM user_lists WHERE list_type = $1', [listType]);
        
        // Fetch details for each item in the list
        const detailedItems = await Promise.all(
            rows.map(item => fetchFromTMDB(`/${item.media_type}/${item.movie_id}`))
        );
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
        filter: filter
    });
});


// Search Route
app.get('/search', async (req, res) => {
    const { query } = req.query;
    if (!query) return res.redirect('/');

    const [data, userLists] = await Promise.all([
        fetchFromTMDB('/search/multi', { query }),
        getUserLists()
    ]);
    
    // Filter out people from search results
    const results = data ? data.results.filter(item => item.media_type === 'movie' || item.media_type === 'tv') : [];
    
    res.render('explore', {
        title: `Search results for "${query}"`,
        mediaType: 'search',
        results,
        TMDB_IMAGE_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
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
    if (!movieId || !mediaType || !listType) {
        return res.status(400).json({ success: false, message: 'Missing parameters.' });
    }

    try {
        // Check if the item already exists in the list
        const existing = await pool.query(
            'SELECT id FROM user_lists WHERE movie_id = $1 AND media_type = $2 AND list_type = $3',
            [movieId, mediaType, listType]
        );

        if (existing.rows.length > 0) {
            // Remove it
            await pool.query('DELETE FROM user_lists WHERE id = $1', [existing.rows[0].id]);
            res.json({ success: true, action: 'removed' });
        } else {
            // Add it
            await pool.query(
                'INSERT INTO user_lists (movie_id, media_type, list_type) VALUES ($1, $2, $3)',
                [movieId, mediaType, listType]
            );
            res.json({ success: true, action: 'added' });
        }
    } catch (error) {
        console.error('Error toggling list item:', error);
        res.status(500).json({ success: false, message: 'Database error.' });
    }
});

// Add this new route to server.js

// API ENDPOINT FOR INFINITE SCROLL
app.get('/api/load-more', async (req, res) => {
    const { endpoint, page = 1, mediaType, query } = req.query;

    if (!endpoint) {
        return res.status(400).json({ success: false, message: 'Endpoint is required.' });
    }

    // Fetch the new page of results from TMDB
    let data;
    if (endpoint === 'search') {
        data = await fetchFromTMDB('/search/multi', { query, page });
    } else {
        data = await fetchFromTMDB(`/${endpoint}`, { page });
    }

    if (!data || !data.results || data.results.length === 0) {
        return res.json({ success: true, html: '', hasMore: false });
    }

    // Filter out people from search results
    const results = endpoint === 'search'
        ? data.results.filter(item => item.media_type === 'movie' || item.media_type === 'tv')
        : data.results;

    // Get user list data to render buttons correctly
    const userLists = await getUserLists();

    // We need to render the movie_card partial for each new item and send it as HTML
    // EJS's app.render is the way to do this without sending the response early
    const renderPromises = results.map(item => {
        return new Promise((resolve, reject) => {
            // Determine the media type for the card
            const itemMediaType = item.media_type || (endpoint.includes('movie') ? 'movie' : 'tv');
            
            req.app.render('partials/movie_card', {
                item: item,
                mediaType: itemMediaType,
                TMDB_IMAGE_URL,
                likedIds: userLists.liked,
                watchLaterIds: userLists.watchLater,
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
    console.log(`Server is running on http://localhost:${PORT}`);
});