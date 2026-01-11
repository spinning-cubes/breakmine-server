const axios = require('axios');

const AUTH_SERVER_BASE_URL = 'http://147.185.221.22:56656';

async function validateTokenAgainstServer(token) {
    const url = AUTH_SERVER_BASE_URL + '/api/validate-token';
    try {
        const response = await axios.get(url, {
            headers: {
                'Authorization': `Bearer ${token}` 
            }
        });
        
        return response.data;
    } catch (error) {
        const status = error.response ? error.response.status : 0;
        const data = error.response ? error.response.data : {};
        if (status === 401) {
            return null; 
        }
        const errorMessage = data.error || `Server returned status ${status}`;
        throw new Error(`Auth Server Request Failed (/api/validate-token): ${errorMessage}`);
    }
}

async function checkIfUserValid(username, token) {
    if (!username || !token) {
        return false;
    }
    
    try {
        const userData = await validateTokenAgainstServer(token); 
        if (!userData || !userData.username) {
            return false;
        }
        return userData.username === username;
        
    } catch (e) {
        console.error("Critical error during token validation:", e.message);
        return false; 
    }
}

async function validateToken(token) {
    if (!token) {
        return null; 
    }
    try {
        const userData = await validateTokenAgainstServer(token);
        return userData ? userData.username : null; 
    } catch (e) {
        console.error("Critical error during token validation:", e.message);
        return null;
    }
}

async function login(username, password) {
    const url = AUTH_SERVER_BASE_URL + '/api/login';
    try {
        const response = await axios.post(url, { username, password });
        return response.data;
    } catch (error) {
        const data = error.response ? error.response.data : {};
        const errorMessage = data.error || "Login failed due to unknown server error.";
        throw new Error(errorMessage);
    }
}


async function getUserInfo(username) {
    const url = AUTH_SERVER_BASE_URL + `/api/user/${username}`;
    try {
        const response = await axios.get(url);
        return response.data;
    } catch (error) {
        const data = error.response ? error.response.data : {};
        const errorMessage = data.error || "Failed to retrieve user info.";
        throw new Error(errorMessage);
    }
}

function expressTokenMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: "Authorization token required and must be in 'Bearer <token>' format" });
    }

    const token = authHeader.split(' ')[1];
    validateToken(token)
        .then(username => {
            if (username) {
                req.username = username; 
                next(); 
            } else {
                res.status(401).json({ error: "Token is invalid or expired" });
            }
        })
        .catch(err => {
            console.error("Middleware failed to contact Auth Server:", err.message);
            res.status(503).json({ error: "Authentication service unavailable. Try again later." });
        });
}

// CONVERSION: Replace all 'export' keywords with 'module.exports'
module.exports = {
    checkIfUserValid,
    validateToken,
    expressTokenMiddleware,
    login,
    getUserInfo
};