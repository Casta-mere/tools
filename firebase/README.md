# Firebase (`firebase/`)

Firebase Admin SDK utilities for user management.

## Setup

Add service account JSON files to this directory (gitignored via `firebaseKey*` — never commit them):

- `firebaseKey-dev.json` — dev Firebase service account
- `firebaseKey-prod.json` — prod Firebase service account

All scripts default to dev; pass `--prod` to target the production project.

## `phoneNumber.js`

Look up a user by phone number (E.164 format), or list all users with phone numbers:

```bash
node phoneNumber.js +60123456789
node phoneNumber.js --prod +60123456789
node phoneNumber.js --list
```

Also exports `getUserByPhoneNumber` and `listUsersWithPhoneNumbers` for use as a module.

## `updateUser.js`

Update a user's profile fields or `role` custom claim (existing custom claims are preserved — only `role` is overwritten):

```bash
node updateUser.js --uid <uid> --displayName "Jane Doe" --email jane@example.com
node updateUser.js --uid <uid> --role admin
node updateUser.js --prod --uid <uid> --email jane@example.com
```

## `findFirstDuplicate.js`

One-off investigation helper: reads duplicate-phone groups produced by `mongo/find-duplicates.js` and queries Firebase Auth creation times for each UID to find when the duplicates first appeared:

```bash
node findFirstDuplicate.js --prod
```
