# Contributing

Bug reports and pull requests are welcome. For a bug, please include the output of `cmux-wrapped doctor`.

```
PYTHONPATH=src python3 -m unittest discover -s tests -t .    # the tests
PYTHONPATH=src python3 -m cmux_wrapped --demo                # the sample deck
(cd web && npm ci && npm run deck)                           # after changing web/deck: rebuilds the file that the package ships
python3 scripts/build_docs.py                                # after that, or after changing the sample
scripts/new_user_test.sh                                     # the built package, in a throwaway home
```

A few rules keep the project what it is:

- Python 3.9 and the standard library only.
- Never write to, lock or truncate anything in `~/.cmuxterm` or a Claude folder.
- No network requests unless the user chooses to share. Only `share` and `unshare` in `online.py` may make one, and `share` shows the exact upload and asks first. The deck makes none.
- A new uploaded field must be added to the list in `online.py`, to `tests/share-example.json` and to the website's privacy page, and must never hold text from the logs.
- A new saved field must be added to the allowlist in `sanitize.py`, and must never hold prompt text, command arguments or file contents.
- Never use real logs in tests, screenshots or issues. Build fixtures with `tests/helpers.py`.
- A new stat needs a test with an answer worked out by hand, and a line in the README.
- If `stats.json` changes shape, update `docs/stats-schema.md`. Raise `SCHEMA_VERSION` if old readers would break.
