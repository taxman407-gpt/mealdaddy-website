# MealDaddy service corrections for the December homepage candidate

The public test site shares production member accounts. The October test database is independent. The manifest records each affected active production service, including the beta aliases that use shared member accounts. It pins the deployed bundle hash, version and authentication setting observed during review.

Use the matching checkout of this pull request. Export the original function with the Supabase management tool, including its files and metadata. Run `node scripts/prepare-reviewed-function.mjs original.json candidate.json` to assemble a candidate for that service. The output contains the corrected files and retains the other files from that specific version. Keep the original export for rollback.

The Stripe webhook verifies Stripe's signature. Member endpoints retain their JWT setting. Test the candidate in an independent project with sandbox billing and test identities. Confirm account creation, recovery, private photos, owner MFA, payment fulfillment and rollback before promoting any bundle or merging the homepage. Apply the reviewed grants migration through the database migration process. After deployment, compare the returned files and authentication settings with the candidate.
