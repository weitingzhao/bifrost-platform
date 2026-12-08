#!/bin/sh
# Forced command of the bifrost-k3s-restart account on a cluster node
# (restart_k3s_service, question:296, 6-compute/I52). The platform's
# computenodes/k3s_restart.go calls it over SSH with exactly one verb:
#   restart  -> sudo -n systemctl restart <unit>; prints "restarted"
#   status   -> systemctl is-active <unit>;       prints "active"
# <unit> is k3s on a control-plane node, k3s-agent on a worker: whichever
# unit file exists. Anything else exits 2 and runs nothing.
#
# Install (an owner card, per node), as root:
#   install -o root -g root -m 0755 bifrost-k3s-restart-ssh.sh /usr/local/sbin/bifrost-k3s-restart-ssh
#   useradd --system --user-group --no-create-home --home-dir /var/lib/bifrost-k3s-restart --shell /bin/sh bifrost-k3s-restart
#   install -d -o root -g root -m 0755 /var/lib/bifrost-k3s-restart /var/lib/bifrost-k3s-restart/.ssh
#
# /etc/sudoers.d/bifrost-k3s-restart (0440; the line for the node's unit only):
#   bifrost-k3s-restart ALL=(root) NOPASSWD: /usr/bin/systemctl restart k3s
#   bifrost-k3s-restart ALL=(root) NOPASSWD: /usr/bin/systemctl restart k3s-agent
#
# /var/lib/bifrost-k3s-restart/.ssh/authorized_keys (root:root 0644):
#   restrict,command="/usr/local/sbin/bifrost-k3s-restart-ssh" ssh-ed25519 AAAA... bifrost-k3s-restart
#
# The platform side holds the private key and this node's pinned host key in
# K3S_RESTART_SSH_DIR (id_ed25519, known_hosts).
set -u
PATH=/usr/sbin:/usr/bin:/sbin:/bin

if [ -f /etc/systemd/system/k3s.service ] || [ -f /lib/systemd/system/k3s.service ] || [ -f /usr/lib/systemd/system/k3s.service ]; then
  unit=k3s
elif [ -f /etc/systemd/system/k3s-agent.service ] || [ -f /lib/systemd/system/k3s-agent.service ] || [ -f /usr/lib/systemd/system/k3s-agent.service ]; then
  unit=k3s-agent
else
  printf '%s\n' 'no k3s or k3s-agent unit on this node' >&2
  exit 3
fi

case "${SSH_ORIGINAL_COMMAND:-}" in
  restart)
    /usr/bin/sudo -n /usr/bin/systemctl restart "$unit" || exit 1
    printf '%s\n' restarted
    ;;
  status)
    state=$(/usr/bin/systemctl is-active "$unit" 2>/dev/null)
    printf '%s\n' "$state"
    [ "$state" = active ] || exit 1
    ;;
  *)
    exit 2
    ;;
esac
