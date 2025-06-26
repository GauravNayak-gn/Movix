// server.js - FINAL, CLEANED, AND CORRECTED VERSION

require('dotenv').config();
const express = require('express');
const axios = require('axios');
const https = require('https');
const path = require('path');
const { pool, setupDatabase } = require('./db');

const httpsAgent = new https.Agent({ keepAlive: true });

const app = express();
const PORT = process.env.PORT || 3000;

// Set up a global genre map
app.locals.genreMap = {};

const loadGenres = async () => {
    try {
        console.log('Fetching genre lists for the main map...');
        const [movieGenres, tvGenres] = await Promise.all([
            fetchFromTMDB('/genre/movie/list'),
            fetchFromTMDB('/genre/tv/list')
        ]);

        const genreMap = {};
        if (movieGenres && movieGenres.genres) {
            movieGenres.genres.forEach(genre => { genreMap[genre.id] = genre.name; });
        }
        if (tvGenres && tvGenres.genres) {
            tvGenres.genres.forEach(genre => { genreMap[genre.id] = genre.name; });
        }
        
        app.locals.genreMap = genreMap;
        console.log('Global genre map loaded successfully.');
        
    } catch (error) {
        console.error('Failed to load global genres:', error);
    }
};

// --- CONFIG AND MIDDLEWARE ---
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_URL = 'https://image.tmdb.org/t/p/w500';
const TMDB_BACKDROP_URL = 'https://image.tmdb.org/t/p/w1280';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/css', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/css')));
app.use('/js', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/js')));
app.use('/tom-select-css', express.static(path.join(__dirname, 'node_modules/tom-select/dist/css')));
app.use('/tom-select-js', express.static(path.join(__dirname, 'node_modules/tom-select/dist/js')));

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// --- HELPER FUNCTIONS ---
const fetchFromTMDB = async (endpoint, params = {}) => {
    try {
        const response = await axios.get(`${TMDB_BASE_URL}${endpoint}`, {
            params: { api_key: TMDB_API_KEY, ...params },
            httpsAgent: httpsAgent,
        });
        return response.data;
    } catch (error) {
        console.error(`Error fetching from TMDB endpoint ${endpoint}:`, error.message);
        return null;
    }
};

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

// --- PAGE ROUTES ---

// Home Page
app.get('/', async (req, res) => {
    // We now fetch a full page for each category to populate the carousels
    const [trending, popular, userLists] = await Promise.all([
        fetchFromTMDB('/trending/all/week', { page: 1 }), // Get a full page of 20
        fetchFromTMDB('/movie/popular', { page: 1 }),     // Get a full page of 20
        getUserLists()
    ]);

    res.render('index', {
        title: 'Movix',
        trending: trending ? trending.results : [],
        popular: popular ? popular.results : [],
        heroMovie: trending?.results?.[0] || null, // Use optional chaining for safety
        TMDB_IMAGE_URL,
        TMDB_BACKDROP_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
        genreMap: req.app.locals.genreMap,
    });
});

// Explore Page (Handles Movies, TV, Liked, Watch Later)
app.get('/explore/:mediaType', async (req, res) => {
    const { mediaType } = req.params;
    const { sort_by = 'popularity.desc', with_genres, filter } = req.query;

    let results = [];
    let availableGenres = [];
    const userLists = await getUserLists();
    let pageTitle = mediaType === 'movie' ? 'Explore Movies' : 'Explore TV Shows';

    if (filter === 'liked' || filter === 'watch_later') {
        pageTitle = filter === 'liked' ? 'My Liked List' : 'My Watch Later List';
        const listType = filter === 'liked' ? 'liked' : 'watch_later';
        const { rows } = await pool.query('SELECT movie_id, media_type FROM user_lists WHERE list_type = $1 ORDER BY created_at DESC', [listType]);
        
        const detailedItems = await Promise.all(
            rows.map(async (dbItem) => {
                const details = await fetchFromTMDB(`/${dbItem.media_type}/${dbItem.movie_id}`);
                if (details) {
                    details.media_type = dbItem.media_type;
                }
                return details;
            })
        );
        results = detailedItems.filter(item => item !== null);
    } else {
        // This is the logic for filterable explore pages
        const genreData = await fetchFromTMDB(`/genre/${mediaType}/list`);
        if (genreData?.genres) {
            availableGenres = genreData.genres;
        }

        const discoverData = await fetchFromTMDB(`/discover/${mediaType}`, { sort_by, with_genres });
        if (discoverData?.results) {
            results = discoverData.results;
        }
    }

    res.render('explore', {
        title: pageTitle,
        mediaType,
        results,
        availableGenres,
        TMDB_IMAGE_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
        filter: filter,
        currentSortBy: sort_by,
        currentGenres: with_genres ? with_genres.split(',') : [],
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
    
    const results = data?.results?.filter(item => item.media_type !== 'person') || [];
    
    res.render('explore', {
        title: `Search results for "${query}"`,
        mediaType: 'search',
        results,
        availableGenres: [], // No genre filter on search page
        TMDB_IMAGE_URL,
        likedIds: userLists.liked,
        watchLaterIds: userLists.watchLater,
        filter: null,
        currentSortBy: 'popularity.desc',
        currentGenres: [],
    });
});

// Details Page - THIS ROUTE WAS MISSING
app.get('/details/:mediaType/:id', async (req, res) => {
    const { mediaType, id } = req.params;
    
    // Fetch movie details, user lists, AND reviews concurrently
    const [details, userLists, reviewsResult] = await Promise.all([
        fetchFromTMDB(`/${mediaType}/${id}`, { append_to_response: 'videos,credits' }),
        getUserLists(),
        pool.query('SELECT * FROM reviews WHERE movie_id = $1 AND media_type = $2 ORDER BY created_at DESC', [id, mediaType])
    ]);
    
    if (!details) return res.status(404).send('Movie or TV Show not found.');

    const uniqueKey = `${mediaType}-${id}`;

    res.render('details', {
        title: details.title || details.name,
        details,
        mediaType,
        reviews: reviewsResult.rows, // Pass the fetched reviews to the template
        TMDB_IMAGE_URL,
        TMDB_BACKDROP_URL,
        isLiked: userLists.liked.has(uniqueKey),
        isWatchLater: userLists.watchLater.has(uniqueKey),
    });
});

// --- API ROUTES ---

// API Endpoint for Toggling List Items
app.post('/list/toggle', async (req, res) => {
    const { movieId, mediaType, listType } = req.body;
    if (!movieId || !mediaType || !listType) {
        return res.status(400).json({ success: false, message: 'Missing parameters.' });
    }
    const parsedMovieId = parseInt(movieId, 10);
    if (isNaN(parsedMovieId)) {
        return res.status(400).json({ success: false, message: 'Invalid movie ID.' });
    }
    try {
        const existing = await pool.query('SELECT id FROM user_lists WHERE movie_id = $1 AND media_type = $2 AND list_type = $3', [parsedMovieId, mediaType, listType]);
        if (existing.rows.length > 0) {
            await pool.query('DELETE FROM user_lists WHERE id = $1', [existing.rows[0].id]);
            res.json({ success: true, action: 'removed' });
        } else {
            await pool.query('INSERT INTO user_lists (movie_id, media_type, list_type) VALUES ($1, $2, $3)', [parsedMovieId, mediaType, listType]);
            res.json({ success: true, action: 'added' });
        }
    } catch (error) {
        console.error('[Toggle Error] Database operation failed:', error);
        res.status(500).json({ success: false, message: 'Database error.' });
    }
});

// API ENDPOINT FOR INFINITE SCROLL
app.get('/api/load-more', async (req, res) => {
    const { endpoint, page = 1, query, sort_by, with_genres } = req.query;
    if (!endpoint) return res.status(400).json({ success: false, message: 'Endpoint is required.' });

    let data;
    if (endpoint === 'search') {
        data = await fetchFromTMDB('/search/multi', { query, page });
    } else {
        data = await fetchFromTMDB(`/${endpoint}`, { page, sort_by, with_genres });
    }

    if (!data || !data.results || data.results.length === 0) {
        return res.json({ success: true, html: '', hasMore: false });
    }

    const results = data.results.filter(item => item.media_type !== 'person');
    const userLists = await getUserLists();
    const renderPromises = results.map(item => {
        return new Promise((resolve, reject) => {
            const itemMediaType = item.media_type || (endpoint.includes('movie') ? 'movie' : 'tv');
            req.app.render('partials/movie_card', {
                item: item,
                mediaType: itemMediaType,
                TMDB_IMAGE_URL,
                likedIds: userLists.liked,
                watchLaterIds: userLists.watchLater,
                genreMap: req.app.locals.genreMap,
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

// API Endpoint to ADD a new review
app.post('/review/add', async (req, res) => {
    // Get all the data from the submitted form
    const { movieId, mediaType, authorName, rating, reviewText } = req.body;

    // Basic validation
    if (!movieId || !mediaType || !authorName || !rating) {
        // Handle error - maybe redirect back with an error message
        return res.status(400).send('Missing required review fields.');
    }

    try {
        await pool.query(
            'INSERT INTO reviews (movie_id, media_type, author_name, rating, review_text) VALUES ($1, $2, $3, $4, $5)',
            [movieId, mediaType, authorName, rating, reviewText]
        );
        // Redirect the user back to the details page they were on
        res.redirect(`/details/${mediaType}/${movieId}`);
    } catch (error) {
        console.error('Error adding review:', error);
        res.status(500).send('Failed to add review.');
    }
});

// --- START SERVER ---
app.listen(PORT, async () => {
    await setupDatabase();
    await loadGenres();
    console.log(`Server is running on http://localhost:${PORT}`);
});