import os
import json
import uuid # Needed for simple token generation
from functools import wraps # Needed for decorator
from flask import Flask, request, jsonify, send_from_directory, send_file
from werkzeug.security import generate_password_hash, check_password_hash
from flask_cors import CORS

app = Flask(__name__)
CORS(app)
DB_FILE = 'users.json'
SKIN_UPLOAD_FOLDER = 'src/skins'
DEFAULT_SKIN_PATH = 'default_skin.png'

os.makedirs(SKIN_UPLOAD_FOLDER, exist_ok=True)

ACTIVE_TOKENS = {}
TOKEN_HEADER = 'Authorization'

# New Constants
MOD_DB_FILE = 'mods.json'
MOD_UPLOAD_FOLDER = 'src/mods'
os.makedirs(MOD_UPLOAD_FOLDER, exist_ok=True)

def load_mods():
    if not os.path.exists(MOD_DB_FILE): return {}
    with open(MOD_DB_FILE, 'r') as f: return json.load(f)

def save_mods(mods):
    with open(MOD_DB_FILE, 'w') as f: json.dump(mods, f, indent=4)

def generate_auth_token(username):
    """Generates a simple UUID-based token and stores it."""
    token = str(uuid.uuid4())
    ACTIVE_TOKENS[token] = username
    return token

def token_required(f):
    """Decorator to check for a valid token in the request header."""
    @wraps(f)
    def decorated(*args, **kwargs):
        # Expecting 'Authorization: Bearer <token>'
        token_with_prefix = request.headers.get(TOKEN_HEADER)

        if not token_with_prefix or not token_with_prefix.startswith('Bearer '):
            return jsonify({"error": "Authorization token is missing or invalid format"}), 401

        token = token_with_prefix.split(' ', 1)[1]
        
        # Check if the token is active
        if token not in ACTIVE_TOKENS:
            return jsonify({"error": "Token is invalid or expired"}), 401
        
        # Pass the username from the token to the decorated function
        kwargs['current_user_username'] = ACTIVE_TOKENS[token]
        return f(*args, **kwargs)

    return decorated
# ---------------------------------------------------------

# ---------------------------------------------------------
# 1. Database Helpers (Persistence)
# ---------------------------------------------------------
# ... (load_users and save_users remain the same)

def load_users():
    """Reads the JSON file and returns the user dictionary."""
    if not os.path.exists(DB_FILE):
        return {}
    try:
        with open(DB_FILE, 'r') as f:
            return json.load(f)
    except (json.JSONDecodeError, IOError):
        return {}

def save_users(users):
    """Writes the user dictionary back to the JSON file."""
    with open(DB_FILE, 'w') as f:
        json.dump(users, f, indent=4)

# ---------------------------------------------------------
# 2. API Endpoints
# ---------------------------------------------------------

# --- MOD API ENDPOINTS ---

@app.route('/api/mod/upload', methods=['POST'])
@token_required
def upload_mod(current_user_username):
    if 'file' not in request.files:
        return jsonify({"error": "No file provided"}), 400
    
    file = request.files['file']
    mod_name = request.form.get('name')
    version = request.form.get('version', '1.0.0')
    description = request.form.get('description', '')

    if not mod_name or file.filename == '':
        return jsonify({"error": "Mod name and file required"}), 400

    mods = load_mods()
    
    # Secure filename and save
    filename = f"{mod_name}_{version}_{uuid.uuid4().hex[:8]}.jmf.zip"
    filepath = os.path.join(MOD_UPLOAD_FOLDER, filename)
    file.save(filepath)

    # Add to database with "Pending" status
    mod_id = str(uuid.uuid4())
    mods[mod_id] = {
        "id": mod_id,
        "name": mod_name,
        "version": version,
        "description": description,
        "author": current_user_username,
        "status": "pending",
        "file_path": filepath,
        "downloads": 0
    }
    save_mods(mods)
    
    return jsonify({"message": "Mod uploaded and awaiting review", "mod_id": mod_id}), 201

@app.route('/api/mod/search', methods=['GET'])
def search_mods():
    query = request.args.get('q', '').lower()
    mods = load_mods()
    
    # Only return approved mods in search
    results = [
        {"name": m['name'], "version": m['version'], "author": m['author'], "description": m['description']}
        for m in mods.values() if m['status'] == 'approved' and query in m['name'].lower()
    ]
    
    return jsonify(results), 200

@app.route('/api/mod/admin_confirm', methods=['POST'])
@token_required
def admin_confirm(current_user_username):
    # Verify if the user from the token has the 'admin' role
    users = load_users()
    if users.get(current_user_username, {}).get('role') != 'admin':
        return jsonify({"error": "Admin privileges required"}), 403

    data = request.json
    mod_id = data.get('mod_id')
    action = data.get('action') # 'approve' or 'reject'

    mods = load_mods()
    if mod_id not in mods:
        return jsonify({"error": "Mod not found"}), 404

    if action == 'approve':
        mods[mod_id]['status'] = 'approved'
    elif action == 'reject':
        mods[mod_id]['status'] = 'rejected'
    
    save_mods(mods)
    return jsonify({"message": f"Mod {action}ed successfully"}), 200

@app.route('/api/mod/download/<version>/<name>', methods=['GET'])
def download_mod(version, name):
    mods = load_mods()
    # Find mod by name and version
    target_mod = next((m for m in mods.values() if m['name'] == name and m['version'] == version and m['status'] == 'approved'), None)

    if not target_mod or not os.path.exists(target_mod['file_path']):
        return jsonify({"error": "Mod file not found"}), 404

    # Increment download counter
    mods[target_mod['id']]['downloads'] += 1
    save_mods(mods)

    return send_file(target_mod['file_path'], as_attachment=True)

@app.route('/api/register', methods=['POST'])
def register():
    data = request.json
    username = data.get('username')
    password = data.get('password')

    if not username or not password:
        return jsonify({"error": "Username and password required"}), 400

    users = load_users()

    if username in users:
        return jsonify({"error": "User already exists"}), 409

    users[username] = {
        "password_hash": generate_password_hash(password),
        "role": "user",
        "skin_file": DEFAULT_SKIN_PATH, 
        "profile": f"Profile data for {username}"
    }
    
    save_users(users)
    
    return jsonify({"message": f"User {username} registered successfully"}), 201

@app.route('/api/login', methods=['POST'])
def login():
    data = request.json
    username = data.get('username')
    password = data.get('password')

    users = load_users()
    user = users.get(username)

    if user and check_password_hash(user['password_hash'], password):
        # Generate and return a new token on successful login
        token = generate_auth_token(username)
        return jsonify({"message": "Login successful", "token": token}), 200
    
    return jsonify({"error": "Invalid credentials"}), 401

# The get_user_info endpoint is NOT protected, as it is often needed to check public profile data.
@app.route('/api/user/<username>', methods=['GET'])
def get_user_info(username):
    users = load_users()
    user = users.get(username)
    
    if not user:
        return jsonify({"error": "User not found"}), 404
    
    return jsonify({
        "username": username,
        "role": user['role'],
        "profile": user['profile'],
        "skin_url": f"/skin/{username}"
    }), 200

# NEW ENDPOINT: Handles file upload for user skins (PROTECTED)
@app.route('/api/upload_skin', methods=['POST'])
@token_required # Apply the protection decorator
def upload_skin(current_user_username):
    # This endpoint is designed to upload the skin for the currently authenticated user
    # We ignore the username from the form and use the one from the token (current_user_username)
    
    if 'file' not in request.files:
        return jsonify({"error": "No file part in the request"}), 400
    
    uploaded_file = request.files['file']
    username = current_user_username # Use the username from the token

    if uploaded_file.filename == '':
        return jsonify({"error": "No selected file"}), 400

    if not uploaded_file.filename.lower().endswith('.png'):
        return jsonify({"error": "File must be a PNG image"}), 415

    users = load_users()
    
    # User must exist, but we already know they are authenticated by the token_required decorator
    # This is an extra check but generally redundant if the token system is robust.
    if username not in users:
        return jsonify({"error": "User associated with token not found"}), 404

    # Save the file with a unique name based on the username
    filename = f"{username}_skin.png"
    filepath = os.path.join(SKIN_UPLOAD_FOLDER, filename)
    
    try:
        uploaded_file.save(filepath)
        
        # Update user database record to point to the new custom skin
        users[username]["skin_file"] = filepath
        save_users(users)
        
        return jsonify({"message": f"Skin uploaded and saved for {username}", "filepath": f"/skin/{username}"}), 200
    except Exception as e:
        return jsonify({"error": f"Failed to save file: {str(e)}"}), 500


# NEW ENDPOINT: Serves the user's skin file as an image (UNPROTECTED)
@app.route('/skin/<username>', methods=['GET'])
def get_user_skin(username):
    users = load_users()
    user = users.get(username)

    if not user:
        return jsonify({"error": "User not found"}), 404
    
    skin_path = user.get("skin_file")

    # 1. Check if the user has a custom skin path
    if skin_path and os.path.exists(skin_path):
        # The os.path.join is important for security, but since we store the full path 
        # (which comes from os.path.join in the upload), we just use it directly.
        # However, we must ensure it's a file within the expected folder for security.
        if skin_path != DEFAULT_SKIN_PATH and not skin_path.startswith(SKIN_UPLOAD_FOLDER + os.sep):
             # This means the path is suspicious (e.g., a path traversal attempt not caught during upload)
             return jsonify({"error": "Invalid skin file path"}), 500
        
        return send_file(skin_path, mimetype='image/png')
    
    # 2. Fallback to the default skin if no custom skin is found
    try:
        return send_file(DEFAULT_SKIN_PATH, mimetype='image/png')
    except FileNotFoundError:
        return jsonify({"error": f"Skin image file not found on server at: {DEFAULT_SKIN_PATH}"}), 404

@app.route('/api/validate-token', methods=['GET'])
@token_required # Use the existing decorator to verify token validity
def validate_token(current_user_username):
    """
    Checks if the token in the Authorization header is active and valid.
    Returns 200 OK and the username if valid.
    Returns 401 Unauthorized if token is missing, invalid, or expired (handled by decorator).
    """
    # If the execution reaches here, the token_required decorator has succeeded.
    return jsonify({
        "message": "Token is valid",
        "username": current_user_username
    }), 200

# NEW ENDPOINT: Simple logout endpoint (clears the token from active tokens)
@app.route('/api/logout', methods=['POST'])
@token_required
def logout(current_user_username):
    # Get the token from the header (the decorator already validated it)
    token_with_prefix = request.headers.get(TOKEN_HEADER)
    token = token_with_prefix.split(' ', 1)[1]
    
    # Remove the token from the active list
    ACTIVE_TOKENS.pop(token, None) # Use pop with None default to avoid error if somehow it's already gone
    
    return jsonify({"message": f"User {current_user_username} logged out successfully"}), 200

# ---------------------------------------------------------
# 3. File Serving (remain the same)
# ---------------------------------------------------------

@app.route('/')
def index():
    if os.path.exists('game.html'):
        return send_from_directory(os.getcwd(), 'game.html')
    return "<h1>Server Running.</h1><p>CORS is now enabled.</p>"

@app.route('/<path:path>')
def serve_static_files(path):
    return send_from_directory(os.getcwd(), path)

# ---------------------------------------------------------
# 4. Run Server (remain the same)
# ---------------------------------------------------------
if __name__ == '__main__':
    print(f"Server running on http://0.0.0.0:8000 (Saving to {DB_FILE})")
    print(f"Skin files will be stored in the '{SKIN_UPLOAD_FOLDER}' directory.")
    app.run(host='0.0.0.0', port=8000)