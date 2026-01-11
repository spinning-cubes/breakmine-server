import socket
import sys
import argparse
import os
import json
from pathlib import Path
import fnmatch

# Configuration Defaults
CONFIG_FILE = '.rsp_config.json'
DEFAULT_HOST = '127.0.0.1'
DEFAULT_PORT = 9000
DEFAULT_IGNORE = [
    "node_modules/*",
    ".git/*",
    "*.pyc",
    "__pycache__/*",
    CONFIG_FILE
]
CHUNK_SIZE = 4096

def auto_create_config():
    """Creates the default .rsp_config.json file if it doesn't exist."""
    config_path = Path(CONFIG_FILE)
    if not config_path.is_file():
        default_config = {
            "server": DEFAULT_HOST,
            "port": DEFAULT_PORT,
            "ignore": DEFAULT_IGNORE
        }
        try:
            with open(config_path, 'w') as f:
                json.dump(default_config, f, indent=4)
            return default_config
        except Exception as e:
            print(f"Error: Could not create default config file {CONFIG_FILE}: {e}")
            return default_config
    return None

def load_config():
    """Reads settings from the .rsp_config.json file, creating it if necessary."""
    
    default_config = auto_create_config()

    config = {
        "server": DEFAULT_HOST,
        "port": DEFAULT_PORT,
        "ignore": DEFAULT_IGNORE
    }

    if default_config:
        config = default_config
    
    config_path = Path(CONFIG_FILE)
    if config_path.is_file():
        try:
            with open(config_path, 'r') as f:
                data = json.load(f)
                
                if 'server' in data:
                    config['server'] = data['server']
                if 'port' in data:
                    config['port'] = int(data['port'])
                if 'ignore' in data and isinstance(data['ignore'], list):
                    config['ignore'] = data['ignore']
                
        except json.JSONDecodeError:
            print(f"Warning: Could not decode JSON from {CONFIG_FILE}. Using internal settings.")
        except Exception as e:
            print(f"Warning: An error occurred reading {CONFIG_FILE}: {e}. Using internal settings.")
            
    return config

def write_config(config_data):
    """Writes the current configuration dictionary back to the file."""
    try:
        # Remove the mandatory self-ignore entry before writing, if present
        config_to_write = config_data.copy()
        if CONFIG_FILE in config_to_write['ignore']:
            config_to_write['ignore'].remove(CONFIG_FILE)
            
        with open(CONFIG_FILE, 'w') as f:
            json.dump(config_to_write, f, indent=4)
        return True
    except Exception as e:
        print(f"Error writing to config file {CONFIG_FILE}: {e}")
        return False


def handle_config_command(current_config, config_args):
    """Processes the --config command for viewing or setting parameters."""
    
    if len(config_args) == 0 or config_args[0].lower() == 'show':
        # Command: --config OR --config show
        already_shown = {}
        for key, value in current_config.items():
            if key == 'ignore':
                print(f"{key.capitalize():<8}: (See below)")
                for pattern in value:
                    if not already_shown.get(f'KTk{pattern}kTK', False):
                        already_shown[f'KTk{pattern}kTK'] = True
                        print(f"  - {pattern}")
            else:
                print(f"{key.capitalize():<8}: {value}")
        
    elif config_args[0].lower() == 'set':
        # Command: --config set key=value
        if len(config_args) < 2:
            print("Error: Missing argument for set. Use: --config set key=value")
            return
            
        setting = config_args[1]
        if '=' not in setting:
            print("Error: Invalid format. Use: --config set key=value")
            return
            
        key, value_str = setting.split('=', 1)
        key = key.lower()
        
        if key not in current_config:
            print(f"Error: Unknown configuration key '{key}'. Valid keys are: {', '.join(current_config.keys())}")
            return
            
        # Update logic based on key type
        try:
            if key == 'port':
                new_value = int(value_str)
                if new_value < 1 or new_value > 65535:
                     raise ValueError("Port must be between 1 and 65535.")
            elif key == 'server':
                new_value = value_str.strip()
            elif key == 'ignore':
                new_value = [p.strip() for p in value_str.split(',') if p.strip()]
            else:
                new_value = value_str.strip()
            
            # Update and save
            current_config[key] = new_value
            if write_config(current_config):
                pass #print(f"Successfully set {key} to {new_value}.")
            
        except ValueError as e:
            print(f"Error setting '{key}': Invalid value or format. {e}")
            
    else:
        print(f"Error: Unknown config command '{config_args[0]}'. Use 'show' or 'set'.")


def is_ignored(path_to_check, patterns):
    """Checks if a path should be ignored based on global patterns."""
    path_str = str(path_to_check)
    for pattern in patterns:
        if fnmatch.fnmatch(path_str, pattern):
            return True
        # Checks for directory matches, like 'node_modules/' for 'node_modules/*'
        if path_str.startswith(pattern.rstrip('*') + os.sep):
            return True
    return False


def get_files_in_directory(start_path_str, ignore_patterns):
    """
    Returns a list of (Path object, relative path string) for all files in a path,
    respecting ignore patterns.
    """
    files = []
    start_path = Path(start_path_str)

    if not start_path.exists():
        print(f"Error: Path not found: {start_path_str}")
        sys.exit(1)
        
    if start_path.is_file():
        relative_path = start_path_str.replace(os.sep, '/') 
        
        if is_ignored(relative_path, ignore_patterns):
            print(f"File '{relative_path}' is ignored by configuration.")
            sys.exit(0)
            
        if ".." in relative_path:
            print(f"Security Alert: Skipping unsafe path: {relative_path}")
            sys.exit(1)
        
        files.append((start_path, relative_path))
        return files
    
    if start_path.is_dir():
        base_dir_to_anchor = start_path.parent
        
        for p in start_path.rglob('*'):
            if p.is_dir():
                try:
                    dir_relative_path = str(p.relative_to(base_dir_to_anchor)).replace(os.sep, '/')
                except ValueError:
                    dir_relative_path = str(p).replace(os.sep, '/')
                    
                if is_ignored(dir_relative_path, ignore_patterns):
                    #p.is_file = lambda: False 
                    continue
            
            if p.is_file():
                try:
                    relative_path = str(p.relative_to(base_dir_to_anchor)).replace(os.sep, '/')
                except ValueError:
                    relative_path = str(p).replace(os.sep, '/')
                
                if is_ignored(relative_path, ignore_patterns):
                    continue

                if ".." in relative_path:
                    print(f"Security Alert: Skipping potentially unsafe path: {relative_path}")
                    continue
                
                files.append((p, relative_path))

    return files

def client_push(host, port, directory, ignore_patterns):
    """Handles the client's --push operation."""
    files_to_push = get_files_in_directory(directory, ignore_patterns)
    num_files = len(files_to_push)
    if num_files == 0:
        print(f"No files found in '{directory}' to PUSH after applying ignore patterns.")
        return

    print(f"PUSHING {num_files} file(s) to {host}:{port}...")

    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.connect((host, port))
            s.sendall(b'PUSH')
            s.sendall(num_files.to_bytes(8, 'big'))
            
            for i, (file_path, rel_path) in enumerate(files_to_push):
                path_bytes = rel_path.encode('utf-8')
                s.sendall(len(path_bytes).to_bytes(4, 'big'))
                s.sendall(path_bytes)

                file_size = file_path.stat().st_size
                s.sendall(file_size.to_bytes(8, 'big'))
                
                print(f"  Sending: {rel_path} ({file_size} bytes)")

                with open(file_path, 'rb') as f:
                    while True:
                        chunk = f.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        s.sendall(chunk)
                
    except ConnectionRefusedError:
        print(f"Error: Could not connect to the RSP server at {host}:{port}. Is the server running?")
    except Exception as e:
        print(f"An error occurred during PUSH: {e}")


def client_pull(host, port, directory, ignore_patterns):
    """Handles the client's --pull operation, sending ignore patterns to the server."""
    print(f"PULLING files from {host}:{port} to local directory '{directory}'...")
    local_base_dir = Path(directory)
    local_base_dir.mkdir(exist_ok=True)
    
    ignore_data = json.dumps(ignore_patterns).encode('utf-8')
    ignore_len = len(ignore_data)
    
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.connect((host, port))
            s.sendall(b'PULL')
            
            s.sendall(ignore_len.to_bytes(4, 'big'))
            s.sendall(ignore_data) 
            
            num_files_bytes = s.recv(8)
            if not num_files_bytes:
                print("Server closed connection or sent no file count.")
                return
            num_files = int.from_bytes(num_files_bytes, 'big')
            
            for i in range(num_files):
                path_len_bytes = s.recv(4)
                if not path_len_bytes: break
                path_len = int.from_bytes(path_len_bytes, 'big')
                rel_path = s.recv(path_len).decode('utf-8')
                
                # Receive file size before ignoring, to correctly consume bytes from socket
                file_size_bytes = s.recv(8)
                file_size = int.from_bytes(file_size_bytes, 'big')

                if not rel_path or rel_path in ['.', './']:
                    print(f"  SKIPPING: Received invalid or base directory path '{rel_path}'.")
                    # Still need to consume the file data from the socket
                    data_received = 0
                    while data_received < file_size:
                        remaining_bytes = file_size - data_received
                        chunk = s.recv(min(CHUNK_SIZE, remaining_bytes))
                        if not chunk: break
                        data_received += len(chunk)
                    continue

                # Security check
                if ".." in rel_path or rel_path.startswith('/'):
                    print(f"Security Alert: Skipping unsafe file path from server: {rel_path}")
                    # Consume the file data from the socket
                    s.recv(file_size) 
                    continue

                if is_ignored(rel_path, ignore_patterns):
                    # Consume the file data from the socket
                    data_received = 0
                    while data_received < file_size:
                        remaining_bytes = file_size - data_received
                        chunk = s.recv(min(CHUNK_SIZE, remaining_bytes))
                        if not chunk: break
                        data_received += len(chunk)
                    continue

                target_path = local_base_dir / rel_path

                
                print(f"  Receiving: {rel_path} ({file_size} bytes)")

                # Create necessary directories
                target_path.parent.mkdir(parents=True, exist_ok=True)

                data_received = 0
                with open(target_path, 'wb') as f:
                    while data_received < file_size:
                        remaining_bytes = file_size - data_received
                        chunk = s.recv(min(CHUNK_SIZE, remaining_bytes))
                        if not chunk: break
                        f.write(chunk)
                        data_received += len(chunk)
                
                if data_received != file_size:
                    print(f"  ERROR: Did not receive full file for {rel_path}. Connection interrupted.")
                    break

            s.shutdown(socket.SHUT_RDWR)
            s.close()

    except ConnectionRefusedError:
        print(f"Error: Could not connect to the RSP server at {host}:{port}. Is the server running?")
    except Exception as e:
        print(f"An error occurred during PULL: {e}")
        pass


if __name__ == '__main__':
    config = load_config()

    parser = argparse.ArgumentParser(description="RSP (Remote Server Push/Pull) client for file synchronization.")
    
    parser.add_argument('--server', type=str, default=config['server'], 
                        help=f"The address of the server. Defaults to '{config['server']}'.")
    
    parser.add_argument('--port', type=int, default=config['port'], 
                        help=f"The port of the server. Defaults to {config['port']}.")
    
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--push', type=str, help="PUSH a file or directory to the server. Argument is the local path.")
    group.add_argument('--pull', type=str, help="PULL files from the server. Argument is the local path to save to.")
    group.add_argument('--config', nargs='+', help="Manage configuration: 'show' or 'set key=value'.")
    
    args = parser.parse_args()
    
    # Extract ignore patterns for both push and pull
    ignore_patterns = config['ignore']

    if args.config:
        handle_config_command(config, args.config)
        
    elif args.push:
        server_host = args.server
        server_port = args.port
        client_push(server_host, server_port, args.push, ignore_patterns)
        
    elif args.pull:
        server_host = args.server
        server_port = args.port
        # Pass ignore_patterns to client_pull
        client_pull(server_host, server_port, args.pull, ignore_patterns)