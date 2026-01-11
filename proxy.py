import asyncio
import websockets
import logging
import json
from typing import Optional, Any

# --- Configuration ---
WS_HOST = '0.0.0.0'
WS_PORT = 8080
# Default values are not strictly needed in this model, but kept for completeness
DEFAULT_MC_HOST = '127.0.0.1' 
DEFAULT_MC_PORT = 25565

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')

# --- Main Connection Handler ---

async def handle_client(websocket: websockets.WebSocketServerProtocol):
    """
    Handles a single incoming WebSocket connection.
    1. Waits for JSON config to determine the target.
    2. Connects to the target.
    3. Proxies all subsequent traffic.
    """
    logging.info(f"WS client connected from {websocket.remote_address}")
    
    mc_host, mc_port = DEFAULT_MC_HOST, DEFAULT_MC_PORT
    mc_reader: Optional[asyncio.StreamReader] = None
    mc_writer: Optional[asyncio.StreamWriter] = None
    connection_established = False

    try:
        # 1. Wait for JSON Configuration to set the target
        while True:
            # Wait indefinitely for the first message (JSON config)
            message = await websocket.recv() 

            if isinstance(message, str):
                try:
                    config = json.loads(message)
                    payload = config.get('payload')
                    host = payload.get('host') if isinstance(payload, dict) else None
                    port = payload.get('port') if isinstance(payload, dict) else None

                    if host and isinstance(host, str) and port and isinstance(port, int):
                        logging.info(f"Configuration received: Target set to {host}:{port}. Connecting...")
                        mc_host, mc_port = host, port
                        
                        # --- CORE CHANGE: Connect immediately after receiving config ---
                        mc_reader, mc_writer = await asyncio.open_connection(mc_host, mc_port)
                        logging.info(f"Successfully connected to TCP server at {mc_host}:{mc_port} (TCP)")
                        connection_established = True
                        break # Configuration and connection successful, exit config loop

                    else:
                        await websocket.send(json.dumps({"status": "error", "message": "Invalid JSON payload structure."}))
                        logging.warning("Received text but payload structure was invalid. Waiting for correction.")
                
                except json.JSONDecodeError:
                    await websocket.send(json.dumps({"status": "error", "message": "Received text, but it was not valid JSON."}))
                    logging.warning("Received text but not valid JSON. Waiting for correction.")
                except ConnectionRefusedError:
                    logging.error(f"Connection refused by Minecraft server at {mc_host}:{mc_port}. Waiting for new config.")
                    await websocket.send(json.dumps({"status": "error", "message": "Connection refused by target MC server."}))
                    # Connection failed, loop again to wait for new config
            
            else:
                await websocket.send(json.dumps({"status": "error", "message": "Expected JSON configuration (text frame) first."}))
                logging.warning("Expected JSON configuration first, received binary data. Waiting for config.")
        
        # 2. Act as Proxy: The next message received by ws_to_mc will be the Handshake packet
        ws_to_mc_task = asyncio.create_task(ws_to_mc(websocket, mc_writer))
        mc_to_ws_task = asyncio.create_task(mc_to_ws(websocket, mc_reader))

        await asyncio.gather(ws_to_mc_task, mc_to_ws_task)

    except ConnectionResetError:
        logging.warning("TCP server connection reset.")
    except websockets.exceptions.ConnectionClosed: 
        logging.info("WebSocket connection closed by client.")
    except Exception as e:
        logging.error(f"An unexpected error occurred: {e}", exc_info=True)

    finally:
        # 3. Clean up connections
        if mc_writer and connection_established:
            mc_writer.close()
            try:
                await mc_writer.wait_closed()
                logging.info("Closed TCP connection to server.")
            except ConnectionResetError:
                logging.warning("TCP connection to server was reset by peer during close attempt.")
            except Exception as e:
                logging.debug(f"Error while waiting for MC writer to close: {e}")
                
        try:
            # Ensure the websocket is closed (fixes AttributeError)
            await websocket.close()
            logging.info("Closed WebSocket connection.")
        except Exception:
            pass


async def ws_to_mc(websocket: websockets.WebSocketServerProtocol, mc_writer: asyncio.StreamWriter):
    """
    Handles traffic from the WebSocket client to the Minecraft server (MC). 
    The very first message received here will be the Handshake packet.
    """
    try:
        async for message in websocket:
            # This handles the Handshake and ALL subsequent packets.
            if not isinstance(message, bytes):
                logging.warning(f"Received unexpected non-binary message type ({type(message)}) in relay loop. Ignoring.")
                # We ignore subsequent text frames, assuming a client error.
                continue

            mc_writer.write(message)
            await mc_writer.drain()

    except Exception as e:
        logging.debug(f"ws_to_mc task failed: {e}")
    finally:
        # This will signal mc_to_ws to exit and trigger main cleanup
        pass 


async def mc_to_ws(websocket: websockets.WebSocketServerProtocol, mc_reader: asyncio.StreamReader):
    """Handles traffic from the Minecraft server (MC) back to the WebSocket client."""
    try:
        while True:
            data = await mc_reader.read(4096)
            if not data:
                break
            await websocket.send(data)

    except Exception as e:
        logging.debug(f"mc_to_ws task failed: {e}")
    finally:
        await websocket.close()

# --- Main Execution ---

async def main():
    logging.info("Starting JSON-Connect-and-Proxy WS->TCP proxy...")
    
    async with websockets.serve(handle_client, WS_HOST, WS_PORT):
        await asyncio.Future()

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logging.info("Proxy stopped by user.")
