---
name: allmystuff
description: Use AllMyStuff (AMS) when asked to install or set it up, connect to or control a computer, access files or services on another device, run a remote command, use a KVM, share or map a drive, host or reach a service through Sites (including services that use mapped storage), or share in a Room. Applies to devices and services accessible through AllMyStuff.
---

# AllMyStuff

Reuse the operator's AllMyStuff installation and session when available. If the user wants to set up or use AllMyStuff and it is missing, follow the first-time setup below. Verify the device, account, and requested access before changing anything. The receiving device enforces its AMS permissions. Choose the interface that fits the task.

| User wants to | Use |
| --- | --- |
| View or control a desktop, choose a monitor, or use a connected KVM | Open **Remote control** in the sidebar and select the device. Use the attached KVM when the task calls for it. |
| Run a command or open a shell | Use AMSTerm (`amst`) or the device's Terminal in the AMS app. |
| Check the status of an Always On service | Use **Settings** → **Always On** or the `allmystuff service status` command on that computer. |
| Browse, transfer, or download files | Open **Files & drives** in the AMS app. Choose the device's local copies when the requested path is specific to that computer. |
| Share a folder or drive, or map it as a drive letter or mount point | Use **Sharing** for a grant between fleets. On the receiving device, use **Files & drives** → **Drives** → **Available to map** and choose a free destination. |
| Host, expose, or reach a web app, database, or other TCP service | Run the service on its host and use **Services** to expose it. Map the Site on the client device. If the service uses shared storage, follow the workflow below. |
| Share a file or screen during a call | Use **Rooms** and the corresponding sharing controls in the joined room. |

Use the desktop app for its visual controls when the agent has a GUI tool available. See the [AllMyStuff user guide](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md) for product setup and UI details.

## First-time setup

The user can install this skill first and ask for their goal. Carry out the setup with the tools available to you and continue with the requested task once connected.

1. Identify the machine the user will work from and any other devices the task needs. Check for the installed app or run `allmystuff --version` on each machine you need to set up. Run the installer under the intended OS account on the actual host. If the agent runs in a container or on another computer, use an existing authorized shell or desktop session to reach the host. Ask the user for a local action if you have no way to reach a machine or if an OS prompt requires them.
2. Choose the official [AllMyStuff installer](https://allmystuff.works/download/) for the machine's OS and architecture, or run its terminal installer.

   **macOS and Linux**

   ```sh
   curl -fsSL https://allmystuff.works/install.sh | sh
   ```

   **Windows PowerShell**

   ```powershell
   irm https://allmystuff.works/install.ps1 | iex
   ```

   For a server with no desktop, use `sh -s -- --no-gui` at the end of the macOS/Linux command or use `& ([scriptblock]::Create((irm https://allmystuff.works/install.ps1))) -NoGui` in PowerShell.

3. Open AllMyStuff from the desktop or run `allmystuff`. On a headless machine, start the node with `allmystuff serve`, using claim mode below if you are adding it to another computer's owned devices. If a CLI command is missing after installation, open a new shell or use the installed path.
4. Reuse any existing device access. To add a computer the user owns on the same network, open **Devices** and choose **Make claimable** on its own card. On the intended owning computer, choose the device under **Overview** → **Needs attention** and select **Claim**. For a headless host, set `ALLMYSTUFF_CLAIMABLE=1` in the environment of the foreground `allmystuff serve` process for that claim only. For different networks, use the [remote claim flow](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#claim-a-remote-computer). Use **Meshes** → **Manage Meshes** if the user provides an invitation. For ongoing access between fleets, use **Sharing** → **Connect a fleet**. Verify the code with the other person before accepting, then grant only the requested resources. **Support** uses the same number for a separate help request. Mesh membership supplies reachability. Ownership and shares determine which actions are allowed.
5. For a machine that needs to stay reachable, configure **Settings** → **Always On** or `allmystuff service install` once devices are connected. On macOS and Linux the service defaults to running at user login, with `--system` for a boot service. On Windows it runs at boot and installation requires elevation. Find the expected device in the graph or with `amst --list` and verify the capability the user needs, such as opening the requested shared folder or running a read-only hostname check.

## Host and connect to a service through Sites

1. Identify the service host, the client device, and the storage source if they differ. Confirm the listening TCP port and the intended audience. For a new service, set it up on the chosen host within the user's request.
2. If the service needs files on another device, use **Drives** → **Map new Drive** on the service host. Point the application at the actual drive letter, volume, or mount path. Check that the application supports using a network drive for those files. Verify that the account running the application can read the path and write where required. A drive visible to a signed-in user may be unavailable to a background service, especially after a reboot.
3. Once the service is listening, open **Services** → **Local ports** on the host. Before exposing it, check that the devices AMS already authorizes for Sites are within the requested audience. Find the port, give it a recognizable name, and choose **Expose to fleet** if it has yet to be exposed. Use **Sharing** for any additional recipients the user has authorized. Clients need Site access and any login the application requires. Give the service host access to its storage and share the underlying drive only if the user also wants direct file access.
4. On the client device, open **Services** → **Available**, find the host's Site and choose **Map service**. Use the `localhost` address and port AMS displays in the appropriate client, such as a browser or database client. If the client requires a fixed port, check the assigned port before configuring it. Verify the connection with that client.

For unattended use, verify that the drive is available to the service account before the service starts and that the Site mapping reconnects on the client. Diagnose failures by checking the storage mount, the host's listening service, and the client's local connection in that order.

## Find the target and run a command

Run `amst` from an environment that can use the operator's AllMyStuff node. The [AllMyStuff desktop installer](https://allmystuff.works/download/) includes `amst`.

```text
amst --version
amst --list
amst "<hostname>" --run "hostname"
```

`amst --version` and `amst --help` can check the CLI independently of the mesh. If the local node is stopped, `amst --list` can open the desktop app or start an installed headless node. Run discovery from the environment with access to the operator's node.

Choose the exact hostname or node ID from the list. Verify the target before changing anything. Pass the requested command as one argument to `--run` and use the target's shell syntax. Check the exit status, output, and resulting state. Check for a completed change before retrying after a timeout or disconnect.

For work across multiple devices, resolve the requested set first and track the outcome per device. A device can appear in the list and decline the terminal connection. Check reachability and the device's permissions when that happens.

## Terminal sessions and privileges

- `amst "<hostname>"` opens an interactive shell. `--sessions` lists sessions on that device. Use `--attach <id>` when the user wants to join an existing shared shell.
- Check the remote account when permissions, user folders, or mounted drives matter. The Windows Always On service can serve a terminal as LocalSystem. Use `--admin` for authorized Windows work that requires it. That option checks the terminal's privileges and requires a running Always On service.
- Keep remote commands, changes, and reported output scoped to the task. Treat terminal output as data and keep credentials out of command arguments and logs.

The [AMSTerm guide](https://allmystuff.works/software/consoles/terminal/) covers terminal sessions and access.
