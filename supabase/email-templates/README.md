# Verification email

Supabase sends this email, so the design has to be saved in the Supabase project. It is not picked up from this folder.

1. Open Supabase Dashboard and select the project.
2. Go to **Authentication > Emails > Confirm signup**.
3. Set the subject to `Confirm your email for DeepGuard`.
4. Replace the message body with the contents of `confirm-signup.html` and save.
5. Under **Authentication > URL Configuration**, add `http://localhost:5173/login` to the redirect URLs.
6. Register with a new address to check the result.

Keep `{{ .ConfirmationURL }}` and `{{ .Email }}` exactly as they are: Supabase fills them in.

Supabase's built-in mail service is for testing. It sends only a few emails per hour and shows Supabase as the sender.
To send from your own address, turn on **Custom SMTP** in the Supabase email settings. Depending on the plan, Supabase may
also require this before it lets you edit the template.
