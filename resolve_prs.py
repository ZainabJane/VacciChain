#!/usr/bin/env python3
"""
Merge all open PRs into the current branch, resolving conflicts by keeping both sides.
"""
import re
import subprocess
import sys
import os

def run(cmd, check=True, capture=False):
    result = subprocess.run(cmd, shell=True, text=True,
                            capture_output=capture)
    if check and result.returncode != 0:
        print(f"ERROR: {cmd}\n{result.stderr}")
        sys.exit(1)
    return result

def resolve_conflicts_keep_both(filepath):
    """Resolve git conflict markers keeping content from both sides."""
    with open(filepath, 'r', errors='replace') as f:
        content = f.read()

    if '<<<<<<<' not in content:
        return False

    pattern = r'<<<<<<< .*?\n(.*?)=======\n(.*?)>>>>>>> .*?\n'

    def keep_both(m):
        ours = m.group(1)
        theirs = m.group(2)
        # Identical — keep one copy
        if ours.strip() == theirs.strip():
            return ours
        # One contains the other — keep the larger
        if ours.strip() in theirs.strip():
            return theirs
        if theirs.strip() in ours.strip():
            return ours
        # Different — keep both
        return ours + theirs

    resolved = re.sub(pattern, keep_both, content, flags=re.DOTALL)

    # Safety check: if markers remain (e.g. nested), abort
    if '<<<<<<<' in resolved:
        print(f"  WARNING: unresolved markers remain in {filepath}")
        return False

    with open(filepath, 'w') as f:
        f.write(resolved)
    return True


PR_TITLES = {
    298: "Fix: 2 issues (#127, #130)",
    299: "Fix: 4 issues (#129, #131, #132, #136)",
    301: "Fix: 4 issues (#146, #147, #148, #149)",
    303: "Fix: 4 issues (#170, #171, #172, #173)",
    304: "Fix: [Backlog 133] Replace placeholder API reference examples with tested contracts",
    306: "Fix: 4 issues (#182, #183, #185, #188)",
    307: "Fix: 2 issues (#195, #198)",
    308: "Fix: 4 issues (#187, #189, #190, #192)",
    309: "Fix: 4 issues (#178, #179, #180, #181)",
    311: "Fix: 3 issues (#204, #206, #207)",
    312: "Fix: 3 issues (#208, #209, #210)",
    313: "Fix: 4 issues (#200, #201, #203, #205)",
    314: "Fix: 2 issues (#197, #199)",
    315: "Fix: 4 issues (#184, #186, #202, #211)",
    316: "Fix: 4 issues (#212, #213, #215, #216)",
    318: "Fix: [Backlog 141] Document supported browser and wallet versions",
    319: "Fix: [Backlog 138] Publish the indexer consistency and recovery guide",
    322: "Fix: [Backlog 153] Clarify regulatory and product claims in public documentation",
    323: "Fix: 2 issues (#152, #154)",
    324: "Fix: 4 issues (#156, #159, #160, #162)",
    326: "Fix: 4 issues (#161, #163, #164, #166)",
    327: "Fix: 4 issues (#223, #225, #232, #233)",
    328: "Fix: 4 issues (#228, #231, #237, #239)",
    329: "Fix: 4 issues (#226, #227, #235, #236)",
    330: "Fix: 4 issues (#221, #222, #229, #230)",
}

prs = sorted(PR_TITLES.keys())

for pr_num in prs:
    title = PR_TITLES[pr_num]
    branch = f"pr-{pr_num}"
    print(f"\n{'='*60}")
    print(f"Merging PR #{pr_num}: {title}")

    # Attempt merge
    result = run(f"git merge --no-ff {branch} --no-commit --no-edit 2>&1", check=False, capture=True)
    merge_out = result.stdout + result.stderr

    # Check for conflicts
    conflict_result = run("git diff --name-only --diff-filter=U", capture=True, check=False)
    conflict_files = [f.strip() for f in conflict_result.stdout.strip().splitlines() if f.strip()]

    if conflict_files:
        print(f"  Conflicts in: {conflict_files}")
        all_resolved = True
        for f in conflict_files:
            if not os.path.exists(f):
                print(f"  SKIP (deleted): {f}")
                run(f"git rm {f}", check=False)
                continue
            ok = resolve_conflicts_keep_both(f)
            if ok:
                run(f"git add '{f}'")
                print(f"  Resolved: {f}")
            else:
                print(f"  FAILED to resolve: {f}")
                all_resolved = False

        if not all_resolved:
            print(f"  ABORTING PR #{pr_num} due to unresolved conflicts")
            run("git merge --abort", check=False)
            continue

    # Stage any remaining changes
    run("git add -A", check=False)

    # Commit
    commit_result = run(
        f'git commit -m "Merge PR #{pr_num}: {title}"',
        check=False, capture=True
    )
    if commit_result.returncode == 0:
        print(f"  ✓ Committed PR #{pr_num}")
    elif "nothing to commit" in (commit_result.stdout + commit_result.stderr):
        print(f"  ✓ PR #{pr_num} - nothing new to commit (already merged)")
        run("git merge --abort 2>/dev/null || true", check=False)
    else:
        print(f"  Commit output: {commit_result.stdout} {commit_result.stderr}")

print("\n\nDone! Summary:")
run("git log --oneline -30")
