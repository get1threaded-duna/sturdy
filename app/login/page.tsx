import LoginForm from './LoginForm';

// Server wrapper so a failed sign-in can say WHY on the page the Builder lands
// on. /auth/callback redirects here with ?error=<reason>; without this the
// reason exists only in a URL nobody reads.
//
// Next 16: searchParams is async.

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return <LoginForm initialError={error ?? null} />;
}
