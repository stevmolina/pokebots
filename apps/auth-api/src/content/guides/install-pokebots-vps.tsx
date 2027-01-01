import { Link } from "@tanstack/solid-router";
import { POKEBOTS_LINKS } from "../../lib/landing-links";

// The published image signs in to the account service of the original product unless these two
// settings name the Pokebots one. The install command of the app sets the same two
// (`installServerCommand` in packages/contracts).
const COMPOSE_OVERRIDE = `cat > compose.override.yaml <<'YAML'
services:
  openbot:
    environment:
      OPENBOT_AUTH_API_URL: https://api.pokebots.xyz
      OPENBOT_REMOTE_SIGNAL_URL: wss://signal.pokebots.xyz/v1/signal
YAML`;

export function InstallPokebotsVPS() {
  return (
    <>
      <p>
        Pokebots on a VPS gives your agents a computer that stays on when you close your laptop. Their files,
        conversations and tools are on the server. You connect from the Pokebots app or your browser.
      </p>

      <p>
        The server is the official Pokebots Docker image. The install script for a direct Ubuntu install still downloads
        the app of the original project, not Pokebots, so this guide does not use it.
      </p>

      <h2>What you need</h2>

      <ul>
        <li>
          A 64-bit x86 (x86_64) Linux VPS. The published image is for this processor type only. It does not run on an
          Arm VPS.
        </li>
        <li>
          Docker Engine and the Docker Compose plugin. To install them, obey the{" "}
          <a href={POKEBOTS_LINKS.dockerInstallUbuntu} rel="noopener noreferrer" target="_blank">
            Docker installation instructions for Ubuntu
          </a>
          .
        </li>
        <li>SSH access to the server.</li>
        <li>The email address of your Pokebots account.</li>
        <li>Access to an AI provider. The server does not include an AI subscription.</li>
      </ul>

      <p>
        Give the server enough memory and disk space for the work of your agents. Browser sessions, coding tools and
        several agents use more memory than one text task.
      </p>

      <h2>1. Connect to your VPS</h2>

      <p>Open a terminal on your computer. Use the login and address that your VPS provider gave you:</p>

      <pre>
        <code>{"ssh YOUR_USER@YOUR_VPS_IP"}</code>
      </pre>

      <p>Run the other commands on the VPS, in this SSH session.</p>

      <h2>2. Download the Compose files</h2>

      <p>Make a new folder. Download the Compose file and the security profile into it:</p>

      <pre>
        <code>
          {
            "mkdir pokebots-vps\ncd pokebots-vps\ncurl -fsSLO \\\n  https://raw.githubusercontent.com/stevmolina/pokebots/main/docker/compose.yaml\ncurl -fsSLO \\\n  https://raw.githubusercontent.com/stevmolina/pokebots/main/docker/seccomp.json"
          }
        </code>
      </pre>

      <h2>3. Set the Pokebots account service</h2>

      <p>
        Add a second Compose file in the same folder. Docker Compose reads it together with <code>compose.yaml</code>.
        Do not skip this step: without it, the server does not use your Pokebots account.
      </p>

      <pre>
        <code>{COMPOSE_OVERRIDE}</code>
      </pre>

      <h2>4. Start the server and sign in</h2>

      <pre>
        <code>
          {
            'sudo docker compose up -d\nsudo docker compose exec openbot openbot login --name "Pokebots VPS"\nsudo docker compose exec openbot openbot status'
          }
        </code>
      </pre>

      <p>
        Enter the email address of your Pokebots account, then the code that Pokebots sends to it. The command in the
        container has the name <code>openbot</code>. Run all later Compose commands from the same folder.
      </p>

      <p>
        Keep the security settings in the Compose file. The security profile lets the Electron sandbox run in the
        container. The server opens no web port.
      </p>

      <h3>Or let the app write the command</h3>

      <p>
        In the Pokebots desktop app, open the server menu and select <strong>New server on another computer</strong>.
        The app shows one command with a one-time code for your account. Run it on a server that has Docker and curl. It
        installs the same image in a container with the name <code>pokebots</code> and signs it in. Then the steps below
        that use Docker Compose do not apply.
      </p>

      <h2>5. Open the server</h2>

      <p>
        Open the Pokebots desktop app or <Link to="/app">Pokebots in your browser</Link> and sign in to the same
        account. Find your server in the server list and select it.
      </p>

      <p>
        Your agents' workspace files and conversations are on the VPS. AI providers, websites and connected services
        still receive the data that a task needs.
      </p>

      <h2>6. Connect a provider and make an agent</h2>

      <p>
        Select the provider that you want to use on the server and complete its sign-in or API key steps in Pokebots. A
        provider that is connected on your laptop is not connected on the VPS.
      </p>

      <p>Then make an agent, give it clear instructions and start with a small task. For example:</p>

      <blockquote>
        <p>
          Create a file called server-check.txt in your workspace. Put today's date and a short description of what you
          can access in it. Do not change system settings or send anything externally.
        </p>
      </blockquote>

      <p>
        Open the file in the agent's workspace and check the result. The{" "}
        <Link to="/guides/$slug" params={{ slug: "pokebots-101" }}>
          first-agent guide
        </Link>{" "}
        tells you more about agent setup.
      </p>

      <h3>Use Hermes Agent on the server</h3>

      <p>
        Open the provider settings of the server and select Download on the Hermes row. To install Hermes from a
        terminal instead, run this on the VPS. Hermes stays in the data volume when you replace the container:
      </p>

      <pre>
        <code>
          {
            "sudo docker compose exec openbot bash -c \\\n  'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash -s -- --non-interactive'\nsudo docker compose restart openbot"
          }
        </code>
      </pre>

      <p>
        Then select Connect on the Hermes row and enter the Nous Portal code. You can also run <code>hermes setup</code>{" "}
        or <code>hermes model</code> in the container to select another model provider.
      </p>

      <h2>Read logs and update the server</h2>

      <pre>
        <code>{"sudo docker compose logs --tail 100 openbot\nsudo docker compose exec openbot openbot status"}</code>
      </pre>

      <p>Before you update, make a backup. An update restarts the server:</p>

      <pre>
        <code>
          {"sudo docker compose pull\nsudo docker compose up -d\nsudo docker compose exec openbot openbot status"}
        </code>
      </pre>

      <p>
        The update replaces the image and keeps the data volume. The <code>latest</code> tag follows new builds. A new
        build can change the database, so do not start an older image on an updated volume.
      </p>

      <h2>Back up the data</h2>

      <p>
        The data volume holds the database, the agent files, the provider sign-ins and the encryption keyring. Stop the
        server, copy the complete volume with your backup tool, then start the server again:
      </p>

      <pre>
        <code>{"sudo docker compose stop"}</code>
      </pre>

      <pre>
        <code>{"sudo docker compose start"}</code>
      </pre>

      <p>
        A copy of the workspace files alone is not a complete backup. Protect a backup as you protect a password, and
        keep a copy away from the VPS.
      </p>

      <h2>If the server does not show in the app</h2>

      <p>
        Make sure that the sign-in command completed and that the app uses the same email address. Then run{" "}
        <code>sudo docker compose ps</code> and read the container logs.
      </p>

      <p>
        If the container reports a user namespace or sandbox problem, make sure that it uses the security profile. Some
        VPS hosts restrict user namespaces or add AppArmor rules. Keep the sandbox on and read the{" "}
        <a href={POKEBOTS_LINKS.dockerDocumentation} rel="noopener noreferrer" target="_blank">
          container documentation
        </a>
        .
      </p>

      <h2>Frequently asked questions</h2>

      <p>
        <strong>Do agents work when I close my laptop?</strong> Yes, while the server runs on the VPS and its network
        and providers are available.
      </p>

      <p>
        <strong>Do I need a domain?</strong> No. The server connects out to the Pokebots account service.
      </p>

      <p>
        <strong>Does the VPS include model access?</strong> No. You connect a provider in Pokebots. You pay the VPS and
        the provider separately.
      </p>

      <p>
        <strong>Can I move my agents to the VPS?</strong> Yes. If you administer both servers, open{" "}
        <strong>Transfer</strong> in <strong>Server settings</strong> in the desktop app and select{" "}
        <strong>Copy to another server</strong>. Select the server that has the agents, then select this VPS as the
        destination. ZIP import also works.
      </p>
    </>
  );
}
