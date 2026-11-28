#!/bin/bash
# fetch-branch.sh <branch> <local name> : fetch a GitHub branch straight into the QA checkout.
source ~/qa-helpers/env.sh
git fetch -q https://github.com/JosephJoshua/bolusi.git "+refs/heads/$1:refs/heads/$2" && git log --oneline -1 $2
