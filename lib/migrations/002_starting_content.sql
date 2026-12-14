-- Starting content the owner can edit or remove from the dashboard.
-- The six categories come from the KONTENT SENSEI brief. The FAQs only describe how this website works
-- (payment, tracking, review of submissions); they make no promises about results, prices or timings.

INSERT INTO categories (name, slug, description, icon, sort) VALUES
  ('Music Distribution', 'music-distribution', 'Submit singles, EPs and albums through our release portal. Every submission is reviewed by our team before it is processed.', 'disc', 10),
  ('Music Marketing', 'music-marketing', 'Marketing support planned around your release, your audience and what you want the music to achieve.', 'megaphone', 20),
  ('Music Promotion', 'music-promotion', 'Promotional packages that put a release in front of more listeners.', 'broadcast', 30),
  ('Artist Development', 'artist-development', 'Support for artists shaping their sound, image and next steps.', 'mic', 40),
  ('Digital Products', 'digital-products', 'Downloadable resources for artists and music teams, available straight after payment.', 'download', 50),
  ('Custom Marketing Packages', 'custom-marketing-packages', 'Tell us what you need and we will send you a quote for a package built around it.', 'sliders', 60);

INSERT INTO faqs (question, answer, sort) VALUES
  ('How do I pay?', 'At checkout you are taken to Paystack''s secure payment page to pay in Naira. Your order is only marked as paid after we confirm the payment with Paystack.', 10),
  ('What happens after I pay?', 'You see a confirmation page with your order reference and receive a confirmation email. We then get to work and email you whenever the status of your order changes.', 20),
  ('Does paying for distribution mean my release is approved?', 'No. Payment covers the service, and every distribution submission is reviewed by our team first. If anything needs fixing, we tell you exactly what to change before we continue.', 30),
  ('What do I need for a distribution submission?', 'Your artist and release details, credits for each track (songwriters, producers and any featured artists), the audio files and your cover artwork. ISRC codes are optional.', 40),
  ('How can I check on my order?', 'Use the link in your confirmation email, or open Find my order and enter your reference and email address to have the link sent to you again.', 50),
  ('Can I get a package that is not listed?', 'Yes. Send a custom request with your brief. We review it and email you a quote with a secure payment link.', 60);
