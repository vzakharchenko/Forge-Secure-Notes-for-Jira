#!/usr/bin/env bash
#
# Installs the app on a site if it is not installed yet, otherwise upgrades it.
#   not installed -> forge install
#   installed     -> forge install --upgrade
#
# Usage: ./forge-install.sh -e <environment> -s <site> [-p <product>]
# Example: ./forge-install.sh -e development -s example.atlassian.net -p Jira
#
# Set DRY_RUN=1 to only print the forge install command that would be executed.
#
set -euo pipefail

ENV=""
SITE=""
PRODUCT="Jira"
while getopts "e:s:p:" opt; do
  case $opt in
    e) ENV="$OPTARG" ;;
    s) SITE="$OPTARG" ;;
    p) PRODUCT="$OPTARG" ;;
    *) echo "Usage: $0 -e <environment> -s <site> [-p <product>]"; exit 2 ;;
  esac
done

if [[ -z "$ENV" || -z "$SITE" ]]; then
  echo "Usage: $0 -e <environment> -s <site> [-p <product>]"
  echo "Example: $0 -e development -s example.atlassian.net -p Jira"
  exit 2
fi

# Fail loudly if the installation list cannot be read: guessing could
# run a plain install over an existing installation (or vice versa).
INSTALLATIONS=$(forge install list --json --non-interactive -e "$ENV")

IS_INSTALLED=$(
  INSTALLATIONS="$INSTALLATIONS" SITE="$SITE" PRODUCT="$PRODUCT" ENV="$ENV" node -e '
    const norm = (s) => String(s).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    const list = JSON.parse(process.env.INSTALLATIONS);
    const found = list.some(
      (i) =>
        i.environment === process.env.ENV &&
        norm(i.site) === norm(process.env.SITE) &&
        String(i.product).toLowerCase() === process.env.PRODUCT.toLowerCase(),
    );
    console.log(found ? "yes" : "no");
  '
)

ARGS=(install -e "$ENV" -s "$SITE" -p "$PRODUCT" --confirm-scopes --non-interactive)
if [[ "$IS_INSTALLED" == "yes" ]]; then
  echo "App is already installed on [$SITE] ($ENV, $PRODUCT): upgrading."
  ARGS+=(--upgrade)
else
  echo "App is not installed on [$SITE] ($ENV, $PRODUCT): installing."
fi

if [[ "${DRY_RUN:-}" == "1" ]]; then
  echo "DRY_RUN: forge ${ARGS[*]}"
  exit 0
fi

forge "${ARGS[@]}"
