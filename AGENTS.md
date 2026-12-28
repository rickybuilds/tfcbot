# Repository instructions

- Unless the user requests otherwise, commit completed task changes and push to origin/main automatically. Keep unrelated edits out of the commit and verify the remote revision.
- Give copyable server commands after pushing. For tfcbot use `cd /root/tfcbot && git pull --ff-only origin main && pm2 restart tfcbot` and check `pm2 logs tfcbot --lines 50`. Only restart affected processes.
- For website changes use `sudo bash /root/noname-v3/update.sh`. For HLTV analysis changes also restart noname-hltv-worker.service when idle and check its journal. Include game server installation or reload commands when game files change. Verify paths and service names against the relevant deployment scripts.
